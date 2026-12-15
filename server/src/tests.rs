use super::*;
use axum::extract::ws::Message;
use futures_util::{SinkExt, StreamExt};
use room::Command;
use sha2::{Digest, Sha256};
use socket::{Link, Packet, Request};
use tokio::time::advance;
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{Message as Wire, client::IntoClientRequest},
};

type Socket = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;
async fn receive(ws: &mut Socket, name: &str) -> Value {
    let message = ws.next().await.unwrap().unwrap();
    let event: Value = serde_json::from_str(message.to_text().unwrap()).unwrap();
    assert_eq!(event["type"], name);
    event
}

#[tokio::test]
async fn websocket_roundtrip() {
    let f = Fixture::new().await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/v1/ws", listener.local_addr().unwrap());
    let routes = router(f.app.clone()).into_make_service_with_connect_info::<SocketAddr>();
    let server = tokio::spawn(async move { axum::serve(listener, routes).await.unwrap() });
    tokio::time::timeout(Duration::from_secs(4), async {
        assert!(connect_async(&url).await.is_err());
        let req = || {
            let mut request = url.as_str().into_client_request().unwrap();
            request
                .headers_mut()
                .insert(header::ORIGIN, ORIGIN.parse().unwrap());
            request
        };
        let (mut a, _) = connect_async(req()).await.unwrap();
        let (mut b, _) = connect_async(req()).await.unwrap();
        let text = |data: Value| Wire::Text(data.to_string().into());
        a.send(text(
            json!({"type":"BIND","creatorTicket":f.field("creatorTicket")}),
        ))
        .await
        .unwrap();
        assert_eq!(receive(&mut a, "BOUND").await["epoch"], 0);
        b.send(text(
            json!({"type":"JOIN","invite":f.field("invite"),"joinProof":URL.encode([7;32])}),
        ))
        .await
        .unwrap();
        assert_eq!(receive(&mut b, "PAIRED").await["role"], "B");
        assert_eq!(receive(&mut a, "PAIRED").await["role"], "A");
        let probe = URL.encode([8; 16]);
        a.send(text(json!({"type":"PING","probeId":probe})))
            .await
            .unwrap();
        assert_eq!(receive(&mut a, "PONG").await["probeId"], probe);
        let record = Wire::Binary(vec![2, 1, 0, 0, 0, 0, 0, 0, 0, 1, 35].into());
        a.send(record.clone()).await.unwrap();
        assert_eq!(b.next().await.unwrap().unwrap(), record);
        b.send(text(json!({"type":"DESTROY"}))).await.unwrap();
        assert_eq!(receive(&mut a, "ENDED").await["reason"], "manual");
        assert_eq!(receive(&mut b, "ENDED").await["reason"], "manual");
    })
    .await
    .unwrap();
    server.abort();
}

const ORIGIN: &str = "http://localhost:5173";
fn localhost() -> IpAddr {
    "127.0.0.1".parse().unwrap()
}
fn headers() -> HeaderMap {
    let mut h = HeaderMap::new();
    h.insert(header::ORIGIN, HeaderValue::from_static(ORIGIN));
    h
}
struct Fixture {
    app: App,
    tx: Address,
    info: Value,
}
struct Client {
    id: u64,
    output: mpsc::Receiver<Packet>,
}
impl Client {
    async fn event(&mut self, event: &str) -> Value {
        let packet = self.output.recv().await.unwrap();
        let Message::Text(data) = packet.message else {
            panic!("expected JSON")
        };
        let value: Value = serde_json::from_str(&data).unwrap();
        assert_eq!(value["type"], event);
        value
    }
}
impl Fixture {
    async fn new() -> Self {
        let app = Service::new(ORIGIN.parse().unwrap(), String::new(), None);
        let body = Create {
            join_verifier: URL.encode(Sha256::digest([7; 32])),
        };
        let Json(info) = create(
            State(app.clone()),
            ConnectInfo(SocketAddr::new(localhost(), 0)),
            headers(),
            Ok(Json(body)),
        )
        .await
        .unwrap();
        let tx = app.registry.lock().unwrap().rooms[info["roomId"].as_str().unwrap()].clone();
        Self { app, tx, info }
    }
    async fn attach(&self, request: Request) -> Result<Client, &'static str> {
        let (link, output) = Link::new();
        let id = link.id;
        let (answer, result) = oneshot::channel();
        self.tx
            .send(Command::Attach {
                ip: localhost(),
                request,
                link,
                answer,
            })
            .await
            .map_err(|_| "GONE")?;
        result.await.unwrap_or(Err("GONE"))?;
        Ok(Client { id, output })
    }
    fn field(&self, key: &str) -> String {
        self.info[key].as_str().unwrap().to_owned()
    }
    async fn bind(&self) -> Client {
        self.attach(Request::Bind {
            creator_ticket: self.field("creatorTicket"),
        })
        .await
        .unwrap()
    }
    async fn join(&self, proof: u8) -> Result<Client, &'static str> {
        self.attach(Request::Join {
            invite: self.field("invite"),
            join_proof: URL.encode([proof; 32]),
        })
        .await
    }
    async fn resume(&self, data: &Value) -> Result<Client, &'static str> {
        self.attach(Request::Resume {
            room_id: self.field("roomId"),
            resume_token: data["resumeToken"].as_str().unwrap().into(),
        })
        .await
    }
    async fn leave(&self, client: &Client) {
        self.tx.send(Command::Leave(client.id)).await.unwrap()
    }
    async fn invite_status(&self) -> StatusCode {
        invitation(
            State(self.app.clone()),
            Path(self.field("invite")),
            Method::HEAD,
        )
        .await
        .status()
    }
    async fn binary(&self, client: &Client, epoch: u64, len: usize) {
        let mut data = vec![0; len];
        data[..2].copy_from_slice(&[2, 3]);
        data[2..10].copy_from_slice(&epoch.to_be_bytes());
        let permit = self
            .app
            .budget
            .clone()
            .try_acquire_many_owned(len as u32)
            .unwrap();
        self.tx
            .send(Command::Binary(client.id, data.into(), permit))
            .await
            .unwrap();
    }
}

#[tokio::test(start_paused = true)]
async fn invitation_boundary_and_replacement_deadline() {
    let f = Fixture::new().await;
    advance(TTL - Duration::from_millis(1)).await;
    let mut a = f.bind().await;
    a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    let paired = b.event("PAIRED").await;
    assert_eq!(
        paired["expiresAt"].as_u64().unwrap(),
        f.info["expiresAt"].as_u64().unwrap() + 1_799_999
    );
    advance(Duration::from_millis(1)).await;
    assert_eq!(a.event("PAIRED").await["epoch"], 1);
    assert!(!f.tx.is_closed());
    let g = Fixture::new().await;
    advance(TTL - Duration::from_secs(1)).await;
    let _creator = g.bind().await;
    advance(Duration::from_secs(1)).await;
    assert_eq!(g.join(7).await.err(), Some("GONE"));
    assert_eq!(g.invite_status().await, StatusCode::GONE);
}

#[tokio::test(start_paused = true)]
async fn bad_proofs_and_join_race() {
    let f = Arc::new(Fixture::new().await);
    let _creator = f.bind().await;
    for i in 0..20 {
        assert_eq!(
            f.join(1).await.err(),
            Some(if i < 12 { "GONE" } else { "LIMIT" })
        )
    }
    assert_eq!(f.invite_status().await, StatusCode::OK);
    let mut tasks = Vec::new();
    for _ in 0..20 {
        let copy = f.clone();
        tasks.push(tokio::spawn(async move { copy.join(7).await }));
    }
    let mut success = 0;
    for task in tasks {
        match task.await.unwrap() {
            Ok(_) => success += 1,
            Err(code) => assert_eq!(code, "GONE"),
        }
    }
    assert_eq!(success, 1);
    assert_eq!(f.invite_status().await, StatusCode::GONE);
}

#[tokio::test(start_paused = true)]
async fn both_offline_rotate_once_and_reject_stale_traffic() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let bound = a.event("BOUND").await;
    assert_eq!(f.resume(&bound).await.err(), Some("BUSY"));
    let mut b = f.join(7).await.unwrap();
    let paired = b.event("PAIRED").await;
    assert!(a.event("PAIRED").await.get("resumeToken").is_none());
    f.leave(&a).await;
    f.leave(&b).await;
    let mut a2 = f.resume(&bound).await.unwrap();
    let updated = a2.event("RESUMED").await;
    assert_eq!(updated["peerOnline"], false);
    assert_eq!(updated["epoch"], 1);
    assert_ne!(updated["resumeToken"], bound["resumeToken"]);
    assert_eq!(f.resume(&bound).await.err(), Some("GONE"));
    let mut b2 = f.resume(&paired).await.unwrap();
    b2.event("RESUMED").await;
    assert_eq!(b2.event("PAIRED").await["epoch"], 2);
    assert_eq!(a2.event("PAIRED").await["epoch"], 2);
    f.leave(&a).await;
    f.binary(&a, 2, 11).await;
    f.binary(&a2, 1, 12).await;
    f.binary(&a2, 2, 13).await;
    assert!(
        matches!(b2.output.recv().await.unwrap().message,Message::Binary(bytes) if bytes.len()==13)
    );
    f.tx.send(Command::Control(a2.id, Some(Request::Destroy {})))
        .await
        .unwrap();
    assert_eq!(b2.event("ENDED").await["reason"], "manual");
    assert_eq!(f.resume(&updated).await.err(), Some("GONE"));
}

#[tokio::test(start_paused = true)]
async fn waiting_grace_busy_join_and_heartbeat_timeout() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let bound = a.event("BOUND").await;
    advance(Duration::from_secs(5)).await;
    let ping = a.event("PING").await;
    let probe_id = ping["probeId"].as_str().unwrap().to_owned();
    f.tx.send(Command::Control(a.id, Some(Request::Pong { probe_id })))
        .await
        .unwrap();
    tokio::task::yield_now().await;
    advance(Duration::from_secs(12)).await;
    assert_eq!(f.join(7).await.err(), Some("BUSY"));
    advance(Duration::from_secs(90)).await;
    let mut a2 = f.resume(&bound).await.unwrap();
    assert_eq!(a2.event("RESUMED").await["expiresAt"], bound["expiresAt"]);
    assert!(f.join(7).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn slow_peer_disconnects_and_grace_expires() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    let paired = b.event("PAIRED").await;
    a.event("PAIRED").await;
    for _ in 0..11 {
        f.binary(&a, 1, BINARY).await
    }
    let offline = a.event("PEER_OFFLINE").await;
    assert_eq!(
        offline["graceEndsAt"].as_u64().unwrap(),
        offline["serverNow"].as_u64().unwrap() + 120_000
    );
    advance(Duration::from_secs(120)).await;
    assert_eq!(f.resume(&paired).await.err(), Some("GONE"));
    assert_eq!(a.event("ENDED").await["reason"], "disconnect");
}

#[test]
fn strict_control_fields_and_trusted_forwarding() {
    for invalid in [
        r#"{"type":"DESTROY","message":"oops"}"#,
        r#"{"type":"DESTROY","type":"DESTROY"}"#,
        r#"{"type":"PING","probeId":"bad="}"#,
        r#"{"type":"JOIN"}"#,
    ] {
        assert!(Request::parse(invalid).is_none())
    }
    let mut h = headers();
    h.insert(
        "x-forwarded-for",
        "1.2.3.4, 2001:db8::abc, 10.1.1.1".parse().unwrap(),
    );
    let app = Service::new(
        ORIGIN.parse().unwrap(),
        String::new(),
        Some((localhost(), 2)),
    );
    assert_eq!(
        app.client(&h, localhost()).unwrap().to_string(),
        "2001:db8::"
    );
    let direct = "127.0.0.2".parse().unwrap();
    assert_eq!(app.client(&h, direct), Ok(direct));
    assert_eq!(
        app.client(&HeaderMap::new(), direct),
        Err(StatusCode::FORBIDDEN)
    );
}

#[tokio::test(start_paused = true)]
async fn last_three_seconds_cannot_extend_chat() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let bound = a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    let paired = b.event("PAIRED").await;
    a.event("PAIRED").await;
    for _ in 0..359 {
        advance(Duration::from_secs(5)).await;
        for client in [&mut a, &mut b] {
            let ping = client.event("PING").await;
            let probe_id = ping["probeId"].as_str().unwrap().to_owned();
            f.tx.send(Command::Control(
                client.id,
                Some(Request::Pong { probe_id }),
            ))
            .await
            .unwrap();
        }
        tokio::task::yield_now().await;
    }
    advance(Duration::from_secs(2)).await;
    f.leave(&a).await;
    let data = b.event("PEER_OFFLINE").await;
    assert_eq!(data["graceEndsAt"], paired["expiresAt"]);
    let mut a2 = f.resume(&bound).await.unwrap();
    assert_eq!(a2.event("RESUMED").await["expiresAt"], paired["expiresAt"]);
    a2.event("PAIRED").await;
    advance(Duration::from_secs(3)).await;
    assert_eq!(a2.event("ENDED").await["reason"], "ttl");
}

#[tokio::test(start_paused = true)]
async fn excessive_epoch_changes_terminate_room() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let mut data = a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    b.event("PAIRED").await;
    for epoch in 2..=7 {
        f.leave(&a).await;
        b.event("PEER_OFFLINE").await;
        a = f.resume(&data).await.unwrap();
        data = a.event("RESUMED").await;
        assert_eq!(b.event("PAIRED").await["epoch"], epoch);
    }
    f.leave(&a).await;
    b.event("PEER_OFFLINE").await;
    assert_eq!(f.resume(&data).await.err(), Some("PROTOCOL"));
    assert_eq!(b.event("ENDED").await["reason"], "protocol");
}
