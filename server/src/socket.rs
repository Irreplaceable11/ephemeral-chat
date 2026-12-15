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
    pub message: Message,
    pub epoch: Option<u64>,
    pub permits: Option<(OwnedSemaphorePermit, OwnedSemaphorePermit)>,
    pub expires: Option<Instant>,
}
pub struct Link {
    pub id: u64,
    pub tx: mpsc::Sender<Packet>,
    pub epoch: Arc<AtomicU64>,
    pub budget: Arc<Semaphore>,
}
impl Link {
    pub fn new() -> (Self, mpsc::Receiver<Packet>) {
        let (tx, rx) = mpsc::channel(192);
        (
            Self {
                id: rand::random(),
                tx,
                epoch: Arc::default(),
                budget: Arc::new(Semaphore::new(512 * 1024)),
            },
            rx,
        )
    }
    pub fn control(&self, json: Value) -> bool {
        self.tx
            .try_send(Packet {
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
    Ok(ws
        .max_message_size(BINARY)
        .max_frame_size(BINARY)
        .on_upgrade(move |socket| async move {
            let _permit = permit;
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
    let (link, mut output) = Link::new();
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
        while let Some(packet) = output.recv().await {
            let _permits = packet.permits;
            if packet
                .epoch
                .is_some_and(|e| epoch.load(Ordering::Acquire) != e)
            {
                continue;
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
