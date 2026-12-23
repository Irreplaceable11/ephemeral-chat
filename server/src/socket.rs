use super::*;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use futures_util::{SinkExt, StreamExt};
use room::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::{sync::OwnedSemaphorePermit, time::timeout};

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "UPPERCASE",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Request {
    Bind {
        creator_ticket: String,
    },
    Join {
        invite: String,
        join_proof: String,
    },
    Resume {
        room_id: String,
        resume_token: String,
    },
    Ping {
        probe_id: String,
    },
    Pong {
        probe_id: String,
    },
    Destroy {},
}
impl Request {
    pub fn parse(input: &str) -> Option<Self> {
        if input.len() > CONTROL {
            return None;
        }
        let request: Self = serde_json::from_str(input).ok()?;
        let valid = match &request {
            Self::Bind { creator_ticket } => decode::<32>(creator_ticket).is_some(),
            Self::Join { invite, join_proof } => {
                decode::<32>(invite).is_some() && decode::<32>(join_proof).is_some()
            }
            Self::Resume {
                room_id,
                resume_token,
            } => decode::<16>(room_id).is_some() && decode::<32>(resume_token).is_some(),
            Self::Ping { probe_id } | Self::Pong { probe_id } => decode::<16>(probe_id).is_some(),
            Self::Destroy {} => true,
        };
        valid.then_some(request)
    }
}
pub struct Packet {
    pub queued: Instant,
    pub message: Message,
    pub epoch: Option<u64>,
    pub permits: Option<(OwnedSemaphorePermit, OwnedSemaphorePermit)>,
    pub expires: Option<Instant>,
}
pub struct Link {
    pub direct: bool,
    pub live_limits: bool,
    pub text_retry: bool,
    pub text_order: bool,
    pub id: u64,
    pub tx: mpsc::Sender<Packet>,
    controls: mpsc::Sender<Packet>,
    pub epoch: Arc<AtomicU64>,
    pub budget: Arc<Semaphore>,
}
pub struct Output {
    controls: mpsc::Receiver<Packet>,
    data: mpsc::Receiver<Packet>,
}
impl Output {
    pub async fn recv(&mut self) -> Option<Packet> {
        tokio::select! {
            biased;
            control = self.controls.recv() => control,
            data = self.data.recv() => data,
        }
    }
}
impl Link {
    pub fn new() -> (Self, Output) {
        let (tx, data) = mpsc::channel(176);
        let (controls, rx) = mpsc::channel(32);
        (
            Self {
                live_limits: false,
                direct: false,
                text_retry: false,
                text_order: false,
                id: rand::random(),
                tx,
                controls,
                epoch: Arc::default(),
                budget: Arc::new(Semaphore::new(512 * 1024)),
            },
            Output { controls: rx, data },
        )
    }
    pub fn control(&self, json: Value) -> bool {
        self.controls
            .try_send(Packet {
                queued: Instant::now(),
                message: Message::Text(json.to_string().into()),
                epoch: None,
                permits: None,
                expires: None,
            })
            .is_ok()
    }
    pub fn current(&self, epoch: u64) {
        self.epoch.store(epoch, Ordering::Release);
    }
}
pub async fn upgrade(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    uri: axum::http::Uri,
    ws: WebSocketUpgrade,
) -> Result<Response, StatusCode> {
    if uri.query().is_some() {
        return Err(StatusCode::BAD_REQUEST);
    }
    let ip = app.client(&headers, peer.ip())?;
    let permit = app
        .sockets
        .clone()
        .try_acquire_owned()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
    let slot = app.connections.take(ip, app.limits.per_ip)?;
    Ok(ws
        .protocols([
            "room-p2p-v4",
            "room-limits-v3",
            "room-p2p-v3",
            "room-limits-v2",
            "room-p2p-v2",
            "room-limits-v1",
        ])
        .max_message_size(BINARY)
        .max_frame_size(BINARY)
        .on_upgrade(move |socket| async move {
            let _permit = permit;
            let _slot = slot;
            session(app, ip, socket).await;
        }))
}
async fn reject(socket: &mut WebSocket, code: &str) {
    let message = Message::Text(json!({"type":"ERROR","code":code}).to_string().into());
    let _ = timeout(Duration::from_secs(2), socket.send(message)).await;
}
async fn session(app: App, ip: IpAddr, mut socket: WebSocket) {
    let first = timeout(Duration::from_secs(5), socket.recv()).await;
    let Some(request) = (match first {
        Ok(Some(Ok(Message::Text(text)))) => Request::parse(&text),
        _ => None,
    }) else {
        return reject(&mut socket, "PROTOCOL").await;
    };
    let address = {
        let registry = app.registry.lock().unwrap();
        match &request {
            Request::Bind { creator_ticket } => registry.tickets.get(creator_ticket).cloned(),
            Request::Join { invite, .. } => registry.invitations.get(invite).cloned(),
            Request::Resume { room_id, .. } => registry.rooms.get(room_id).cloned(),
            _ => None,
        }
    };
    let Some(address) = address else {
        let code = if matches!(
            request,
            Request::Bind { .. } | Request::Join { .. } | Request::Resume { .. }
        ) {
            "GONE"
        } else {
            "PROTOCOL"
        };
        return reject(&mut socket, code).await;
    };
    let (mut link, mut output) = Link::new();
    link.live_limits = socket.protocol().is_some();
    if let Some(protocol) = socket.protocol() {
        link.text_order = protocol == "room-p2p-v4" || protocol == "room-limits-v3";
        link.direct =
            protocol == "room-p2p-v4" || protocol == "room-p2p-v3" || protocol == "room-p2p-v2";
        link.text_retry =
            link.text_order || protocol == "room-p2p-v3" || protocol == "room-limits-v2";
    }
    let id = link.id;
    let epoch = link.epoch.clone();
    let (answer, result) = oneshot::channel();
    if address
        .send(Command::Attach {
            ip,
            request,
            link,
            answer,
        })
        .await
        .is_err()
    {
        return reject(&mut socket, "GONE").await;
    }
    if let Err(code) = result.await.unwrap_or(Err("GONE")) {
        return reject(&mut socket, code).await;
    }
    let (mut sink, mut source) = socket.split();
    let write = async {
        'write: while let Some(packet) = output.recv().await {
            let _permits = packet.permits;
            let mut size = 0;
            if let (Some(e), Message::Binary(bytes)) = (packet.epoch, &packet.message) {
                size = bytes.len();
                let ready = app.egress.take(bytes.len());
                tokio::pin!(ready);
                // Never reorder ciphertext. Only relay control messages may pass it.
                while epoch.load(Ordering::Acquire) == e {
                    tokio::select! {
                        biased;
                        control = output.controls.recv() => {
                            let Some(control) = control else { break 'write };
                            if !matches!(timeout(Duration::from_secs(3), sink.send(control.message)).await, Ok(Ok(()))) {
                                break 'write;
                            }
                        }
                        _ = &mut ready => break,
                    }
                }
                if epoch.load(Ordering::Acquire) != e {
                    continue;
                }
            }
            let mut deadline = Instant::now() + Duration::from_secs(3);
            if let Some(expires) = packet.expires {
                deadline = deadline.min(expires)
            }
            if deadline <= Instant::now()
                || !matches!(
                    tokio::time::timeout_at(deadline, sink.send(packet.message)).await,
                    Ok(Ok(()))
                )
            {
                break;
            }
            if size != 0 && app.limits.adaptive {
                app.egress.traffic.sent(size, packet.queued.elapsed());
            }
        }
        let _ = timeout(Duration::from_secs(1), sink.close()).await;
    };
    let read = async {
        let mut start = Instant::now();
        let (mut frames, mut bytes, mut controls) = (0, 0, 0);
        while let Some(Ok(message)) = source.next().await {
            if start.elapsed() >= Duration::from_secs(1) {
                start = Instant::now();
                frames = 0;
                bytes = 0;
                controls = 0;
            }
            let command = match message {
                Message::Close(_) => break,
                Message::Text(text) => {
                    controls += 1;
                    if controls > 32 {
                        break;
                    }
                    Command::Control(id, Request::parse(&text))
                }
                Message::Binary(data) => {
                    frames += 1;
                    bytes += data.len();
                    if frames > 150 || bytes > 4 * 1024 * 1024 {
                        break;
                    }
                    let Ok(permit) = app.budget.clone().try_acquire_many_owned(data.len() as u32)
                    else {
                        break;
                    };
                    Command::Binary(id, data, permit)
                }
                _ => continue,
            };
            if address.send(command).await.is_err() {
                break;
            }
        }
    };
    tokio::select! {_ = write=>{},_ = read=>{}}
    let _ = address.send(Command::Leave(id)).await;
}
