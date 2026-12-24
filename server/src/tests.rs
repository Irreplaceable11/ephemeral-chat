use super::*;
use axum::extract::ws::Message;
use futures_util::{SinkExt, StreamExt};
use room::Command;
use sha2::{Digest, Sha256};
use socket::{Link, Request};
use tokio::time::advance;
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{Message as Wire, client::IntoClientRequest},
};

mod cleanup;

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
        // An encrypted frame queue must not hold up relay probes for this socket.
        let mut frame = vec![0; 32768];
        frame[..2].copy_from_slice(&[2, 3]);
        frame[9] = 1;
        let started = Instant::now();
        for i in 0..10 {
            frame[10] = i;
            a.send(Wire::Binary(frame.clone().into())).await.unwrap();
        }
        assert!(matches!(b.next().await.unwrap().unwrap(), Wire::Binary(bytes) if bytes[10] == 0));
        b.send(text(json!({"type":"PING","probeId":probe})))
            .await
            .unwrap();
        let mut next = 1;
        let mut pong = false;
        for _ in 0..10 {
            match b.next().await.unwrap().unwrap() {
                Wire::Binary(bytes) => {
                    assert_eq!(bytes[10], next);
                    next += 1;
                }
                Wire::Text(raw) => {
                    assert_eq!(serde_json::from_str::<Value>(&raw).unwrap()["type"], "PONG");
                    assert!(next < 10);
                    pong = true;
                }
                _ => panic!("unexpected response"),
            }
        }
        assert!(pong && next == 10);
        assert!(started.elapsed() >= Duration::from_millis(635));
        b.send(text(json!({"type":"DESTROY"}))).await.unwrap();
        assert_eq!(receive(&mut a, "ENDED").await["reason"], "manual");
        assert_eq!(receive(&mut b, "ENDED").await["reason"], "manual");
    })
    .await
    .unwrap();
    server.abort();
}

const ORIGIN: &str = "http://localhost:5173";

#[test]
fn reject_invalid_limits_and_honor_overrides() {
    let load =
        |name: &str, value: &str| limits::Limits::load(|k| (k == name).then(|| value.to_owned()));
    for (key, value) in [
        ("PUBLIC_BANDWIDTH_MBPS", "0"),
        ("SERVER_MODE", "share"),
        ("CPU_SHARE_PERCENT", "0"),
        ("MEMORY_SHARE_PERCENT", "101"),
        ("BANDWIDTH_SHARE_PERCENT", "0.5"),
        ("ADAPTIVE_LIMITS", "false"),
        ("TOKIO_WORKER_THREADS", "0"),
        ("MAX_ROOMS", "0"),
        ("MAX_SOCKETS", "-1"),
        ("MAX_FILE_MIB", "26"),
        ("MAX_IMAGE_MIB", "11"),
        ("IMAGE_TARGET_KIB", "2049"),
        ("RELAY_BULK_KBPS", "4501"),
        ("RELAY_BUFFER_MIB", "bad"),
    ] {
        assert!(load(key, value).is_err());
    }
    let cfg = load("RELAY_EGRESS_KBPS", "9000").unwrap();
    assert_eq!(cfg.bulk_kbps, 7000);
    assert_eq!(load("MAX_SOCKETS", "32").unwrap().sockets, 32);
}

#[test]
fn bandwidth_profiles_and_explicit_pins() {
    use adaptive::{Level, Policy};
    for (mbps, file, image, target) in [
        (5, 10, 2, 400),
        (10, 15, 3, 600),
        (20, 25, 5, 800),
        (50, 25, 10, 1200),
    ] {
        let cfg = limits::Limits::load(|k| match k {
            "SERVER_MODE" => Some("dedicated".into()),
            "PUBLIC_BANDWIDTH_MBPS" => Some(mbps.to_string()),
            _ => None,
        })
        .unwrap();
        assert_eq!((cfg.total_kbps, cfg.bulk_kbps), (mbps * 900, mbps * 700));
        assert_eq!(
            (cfg.file_mib, cfg.image_mib, cfg.target_kib),
            (file, image, target)
        );
    }
    let cfg = limits::Limits::load(|key| match key {
        "IMAGE_TARGET_KIB" => Some("280".into()),
        "RELAY_BULK_KBPS" => Some("2100".into()),
        "ADAPTIVE_LIMITS" => Some("0".into()),
        _ => None,
    })
    .unwrap();
    assert!(!cfg.adaptive);
    for level in [Level::Idle, Level::Busy, Level::Overloaded] {
        let p = Policy::new(&cfg, level);
        assert_eq!((p.bulk_kbps, p.target_kib), (2100, 280));
    }
}

#[tokio::test(start_paused = true)]
async fn overloaded_policy_preserves_room_and_recovers() {
    use adaptive::{Level, Policy};
    let f = Fixture::new().await;
    let new_room = || {
        create(
            State(f.app.clone()),
            ConnectInfo(SocketAddr::new(localhost(), 0)),
            headers(),
            Ok(Json(Create {
                join_verifier: URL.encode([0; 32]),
            })),
        )
    };
    let mut a = f.bind().await;
    a.event("BOUND").await;
    f.app
        .egress
        .set_policy(Policy::new(&f.app.limits, Level::Overloaded));
    assert_eq!(new_room().await.unwrap_err(), StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(limits::client(State(f.app.clone())).await.0["paused"], true);
    let mut b = f.join(7).await.unwrap();
    b.event("PAIRED").await;
    a.event("PAIRED").await;
    advance(Duration::from_secs(5)).await;
    let ping = a.event("PING").await;
    assert!(ping.get("paused").is_none(), "legacy connection");
    let update = b.event("PING").await;
    assert_eq!(update["paused"], true);
    assert_eq!(update["targetKiB"], 150);
    assert_eq!(update["bulkKbps"], 666);
    f.app
        .egress
        .set_policy(Policy::new(&f.app.limits, Level::Normal));
    advance(Duration::from_secs(5)).await;
    let update = b.event("PING").await;
    assert_eq!(update["paused"], false);
    assert_eq!(update["bulkKbps"], 2333);
    assert!(new_room().await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn ciphertext_limits_share_one_budget_across_connections() {
    let app = Fixture::with_limits(
        limits::Limits::load(|key| (key == "SERVER_MODE").then(|| "dedicated".into())).unwrap(),
    )
    .await
    .app;
    let Json(config) = limits::client(State(app.clone())).await;
    assert_eq!(
        config,
        json!({"fileMiB":10,"imageMiB":2,"targetKiB":400,"bulkKbps":3500,"paused":false})
    );
    let start = Instant::now();
    let writer = || async {
        for _ in 0..10 {
            app.egress.take(32768).await;
        }
        start.elapsed()
    };
    let (a, b) = tokio::join!(writer(), writer());
    let elapsed = a.max(b);
    // Two concurrent streams share 437500 B/s with a single 48 KiB initial burst.
    assert!((1385..=1400).contains(&elapsed.as_millis()), "{elapsed:?}");
    assert!(a.abs_diff(b) < Duration::from_millis(200));
    advance(Duration::from_secs(1)).await;
    let start = Instant::now();
    for _ in 0..300 {
        app.egress.take(2048).await;
    }
    assert!((1004..=1015).contains(&start.elapsed().as_millis()));
}

#[tokio::test(start_paused = true)]
async fn small_records_can_pass_saturated_bulk_traffic_on_another_socket() {
    let app = Fixture::new().await.app;
    app.egress.take(BINARY).await;
    let start = Instant::now();
    let (_, small) = tokio::join!(app.egress.take(BINARY), async {
        app.egress.take(512).await;
        start.elapsed()
    });
    assert!(small < Duration::from_millis(5));
    assert!(start.elapsed() >= Duration::from_millis(112));
}
#[tokio::test]
async fn connection_slots_release_on_close_and_auth_timeout() {
    let f = Fixture::new().await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/v1/ws", listener.local_addr().unwrap());
    let routes = router(f.app.clone()).into_make_service_with_connect_info::<SocketAddr>();
    let server = tokio::spawn(async move { axum::serve(listener, routes).await.unwrap() });
    let req = || {
        let mut request = url.as_str().into_client_request().unwrap();
        request
            .headers_mut()
            .insert(header::ORIGIN, ORIGIN.parse().unwrap());
        request
    };
    tokio::time::timeout(Duration::from_secs(10), async {
        let mut slots = Vec::new();
        for _ in 0..f.app.limits.per_ip {
            slots.push(connect_async(req()).await.unwrap().0);
        }
        let Err(tokio_tungstenite::tungstenite::Error::Http(response)) = connect_async(req()).await
        else {
            panic!("expected a rejected upgrade");
        };
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        drop(slots.pop());
        while f.app.connections.0.lock().unwrap().get(&localhost()) == Some(&f.app.limits.per_ip) {
            tokio::task::yield_now().await;
        }
        let (mut idle, _) = connect_async(req()).await.unwrap();
        drop(slots);
        let started = Instant::now();
        assert_eq!(receive(&mut idle, "ERROR").await["code"], "PROTOCOL");
        assert!(started.elapsed() >= Duration::from_secs(4));
        while f.app.sockets.available_permits() != f.app.limits.sockets {
            tokio::task::yield_now().await;
        }
        assert!(f.app.connections.0.lock().unwrap().is_empty());
    })
    .await
    .unwrap();
    server.abort();
}

#[tokio::test(start_paused = true)]
async fn rate_tables_keep_live_limits_and_reclaim_expired_entries() {
    let mut registry = Registry::default();
    for n in 0..MAX_IPS as u32 {
        let ip = IpAddr::V4(n.into());
        assert!(allow_ip(&mut registry.created, ip, 1));
    }
    assert!(!allow_ip(&mut registry.created, localhost(), 1));
    advance(Duration::from_secs(59)).await;
    assert!(allow_ip(&mut registry.failures, localhost(), 1));
    assert_eq!(registry.prune_rates(), (MAX_IPS, 1));
    advance(Duration::from_secs(1)).await;
    assert_eq!(registry.prune_rates(), (0, 1));
    assert!(allow_ip(&mut registry.created, localhost(), 1));
    assert!(!allow_ip(&mut registry.failures, localhost(), 1));
}
#[tokio::test(start_paused = true)]
async fn waiting_limits_and_html_opt_in() {
    let f = Fixture::new().await;
    assert_eq!(f.invite_status().await, StatusCode::OK);
    let response = invitation(State(f.app.clone()), Path(f.field("invite")), Method::GET).await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let create_one = || {
        create(
            State(f.app.clone()),
            ConnectInfo(SocketAddr::new(localhost(), 0)),
            headers(),
            Ok(Json(Create {
                join_verifier: URL.encode([0; 32]),
            })),
        )
    };
    for i in 1..f.app.limits.waiting {
        if i % 10 == 0 {
            advance(Duration::from_secs(61)).await;
        }
        let _ = create_one().await.unwrap();
    }
    advance(Duration::from_secs(61)).await;
    assert_eq!(
        create_one().await.unwrap_err(),
        StatusCode::TOO_MANY_REQUESTS
    );
    let _a = f.bind().await;
    let _b = f.join(7).await.unwrap();
    let _ = create_one().await.unwrap();
    advance(TTL + Duration::from_secs(1)).await;
    tokio::task::yield_now().await;
    assert!(f.app.waiting.0.lock().unwrap().is_empty());
}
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
    output: socket::Output,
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
        Self::with_limits(limits::Limits::load(|_| None).unwrap()).await
    }
    async fn with_limits(limits: limits::Limits) -> Self {
        let app = Service::new(Some(ORIGIN.parse().unwrap()), None, None, false, limits);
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
        self.attach_with_text(request, false, false).await
    }
    async fn attach_with_text(
        &self,
        request: Request,
        text_retry: bool,
        text_order: bool,
    ) -> Result<Client, &'static str> {
        let (mut link, output) = Link::new();
        link.text_retry = text_retry;
        link.text_order = text_order;
        // Exercise both a legacy creator and a guest supporting live updates.
        link.live_limits = matches!(request, Request::Join { .. });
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
async fn invalid_join_requests_preserve_the_invitation() {
    let f = Arc::new(Fixture::new().await);
    let _creator = f.bind().await;
    let missing = json!({"type":"JOIN", "invite": f.field("invite")});
    assert!(Request::parse(&missing.to_string()).is_none());
    let mut attempts = Vec::new();
    for _ in 0..20 {
        let room = f.clone();
        attempts.push(tokio::spawn(async move { room.join(1).await }));
    }
    let mut limited = 0;
    for attempt in attempts {
        match attempt.await.unwrap().err() {
            Some("GONE") => (),
            Some("LIMIT") => limited += 1,
            _ => panic!("unexpected join result"),
        }
    }
    assert_eq!(limited, 8);
    assert_eq!(f.invite_status().await, StatusCode::OK);
    assert!(f.join(7).await.is_ok());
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
async fn network_switch_replaces_only_an_unresponsive_link_on_retry() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let bound = a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    let paired = b.event("PAIRED").await;
    a.event("PAIRED").await;

    assert_eq!(f.resume(&bound).await.err(), Some("BUSY"));
    advance(Duration::from_secs(1)).await;
    assert_eq!(f.resume(&bound).await.err(), Some("BUSY"));
    advance(Duration::from_secs(2)).await;
    let mut replacement = f.resume(&bound).await.unwrap();
    b.event("PEER_OFFLINE").await;
    assert_eq!(b.event("PAIRED").await["epoch"], 2);
    let resumed = replacement.event("RESUMED").await;
    assert_eq!(resumed["expiresAt"], paired["expiresAt"]);
    assert_eq!(replacement.event("PAIRED").await["epoch"], 2);
    assert_eq!(f.resume(&bound).await.err(), Some("GONE"));
    f.leave(&a).await;
    f.binary(&a, 2, 11).await;
    f.binary(&replacement, 2, 12).await;
    assert!(
        matches!(b.output.recv().await.unwrap().message, Message::Binary(bytes) if bytes.len()==12)
    );
}

#[tokio::test(start_paused = true)]
async fn network_switch_probe_preserves_a_responsive_link() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let bound = a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    b.event("PAIRED").await;
    a.event("PAIRED").await;
    assert_eq!(f.resume(&bound).await.err(), Some("BUSY"));
    let ping = tokio::time::timeout(Duration::from_millis(100), a.event("PING"))
        .await
        .unwrap();
    advance(Duration::from_secs(3)).await;
    let probe_id = ping["probeId"].as_str().unwrap().to_owned();
    f.tx.send(Command::Control(a.id, Some(Request::Pong { probe_id })))
        .await
        .unwrap();
    assert_eq!(f.resume(&bound).await.err(), Some("BUSY"));
    f.binary(&a, 1, 12).await;
    assert!(matches!(
        b.output.recv().await.unwrap().message,
        Message::Binary(_)
    ));
}

#[tokio::test(start_paused = true)]
async fn network_switch_requires_two_recent_valid_requests() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    let paired = b.event("PAIRED").await;
    a.event("PAIRED").await;
    let invalid = json!({"resumeToken": token()});
    assert_eq!(f.resume(&invalid).await.err(), Some("GONE"));
    advance(Duration::from_secs(3)).await;
    assert_eq!(f.resume(&paired).await.err(), Some("BUSY"));
    // An abandoned attempt must not let a later one skip the liveness check.
    advance(Duration::from_secs(13)).await;
    assert_eq!(f.resume(&paired).await.err(), Some("BUSY"));
    advance(Duration::from_secs(3)).await;
    assert!(f.resume(&paired).await.is_ok());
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
    advance(Duration::from_secs(30)).await;
    assert_eq!(f.join(7).await.err(), Some("BUSY"));
    advance(Duration::from_secs(90)).await;
    let mut a2 = f.resume(&bound).await.unwrap();
    assert_eq!(a2.event("RESUMED").await["expiresAt"], bound["expiresAt"]);
    assert!(f.join(7).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn resume_grace_boundaries_for_waiting_and_paired_rooms() {
    // T27. Start a fresh room at each boundary so a successful resume
    // cannot rotate the token or reset the timer for the next case.
    for (paired, grace_ms) in [(false, 180_000), (true, 300_000)] {
        for elapsed in [grace_ms - 1, grace_ms, grace_ms + 1] {
            let f = Fixture::new().await;
            let mut a = f.bind().await;
            let bound = a.event("BOUND").await;
            if paired {
                let mut b = f.join(7).await.unwrap();
                b.event("PAIRED").await;
                a.event("PAIRED").await;
                f.leave(&a).await;
                b.event("PEER_OFFLINE").await;
                f.leave(&b).await;
            } else {
                f.leave(&a).await;
                // BUSY acknowledges the disconnect without consuming the invite.
                assert_eq!(f.join(7).await.err(), Some("BUSY"));
            }
            advance(Duration::from_millis(elapsed)).await;
            let result = f.resume(&bound).await;
            if elapsed < grace_ms {
                let mut resumed = result.unwrap();
                assert_eq!(resumed.event("RESUMED").await["epoch"], u64::from(paired));
            } else {
                assert_eq!(result.err(), Some("GONE"));
                assert_eq!(f.invite_status().await, StatusCode::GONE);
                assert!(f.app.registry.lock().unwrap().rooms.is_empty());
            }
        }
    }
}

#[tokio::test(start_paused = true)]
async fn busy_does_not_consume_invitation_or_start_chat_clock() {
    // T31. The creator is offline for 90 s. The guest retries after 60 s.
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let bound = a.event("BOUND").await;
    f.leave(&a).await;
    assert_eq!(f.join(7).await.err(), Some("BUSY"));
    advance(Duration::from_secs(60)).await;
    assert_eq!(f.join(7).await.err(), Some("BUSY"));
    assert_eq!(f.invite_status().await, StatusCode::OK);
    advance(Duration::from_secs(30)).await;
    let mut resumed = f.resume(&bound).await.unwrap();
    assert_eq!(
        resumed.event("RESUMED").await["expiresAt"],
        bound["expiresAt"]
    );
    let mut guest = f.join(7).await.unwrap();
    let paired = guest.event("PAIRED").await;
    assert_eq!(
        paired["expiresAt"].as_u64().unwrap(),
        bound["expiresAt"].as_u64().unwrap() + 90_000
    );
    assert_eq!(f.invite_status().await, StatusCode::GONE);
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
        offline["serverNow"].as_u64().unwrap() + 300_000
    );
    advance(Duration::from_secs(300)).await;
    assert_eq!(f.resume(&paired).await.err(), Some("GONE"));
    assert_eq!(a.event("ENDED").await["reason"], "disconnect");
}

#[tokio::test(start_paused = true)]
async fn retry_requires_both_peers_and_heartbeat_tolerates_a_short_pause() {
    for (supported, ordered) in [(false, false), (true, false), (true, true)] {
        let f = Fixture::new().await;
        let mut a = f
            .attach_with_text(
                Request::Bind {
                    creator_ticket: f.field("creatorTicket"),
                },
                true,
                true,
            )
            .await
            .unwrap();
        let bound = a.event("BOUND").await;
        advance(Duration::from_secs(9)).await;
        let mut b = f
            .attach_with_text(
                Request::Join {
                    invite: f.field("invite"),
                    join_proof: URL.encode([7; 32]),
                },
                supported,
                ordered,
            )
            .await
            .unwrap();
        for client in [&mut a, &mut b] {
            let paired = client.event("PAIRED").await;
            assert_eq!(paired.get("textRetry"), supported.then_some(&json!(true)));
            assert_eq!(paired.get("textOrder"), ordered.then_some(&json!(true)));
        }
        advance(Duration::from_secs(1)).await;
        let ping = a.event("PING").await;
        advance(Duration::from_secs(19)).await;
        let probe_id = ping["probeId"].as_str().unwrap().to_owned();
        f.tx.send(Command::Control(a.id, Some(Request::Pong { probe_id })))
            .await
            .unwrap();
        tokio::task::yield_now().await;
        advance(Duration::from_secs(2)).await;
        assert_eq!(f.resume(&bound).await.err(), Some("BUSY"));
        advance(Duration::from_secs(28)).await;
        assert!(f.resume(&bound).await.is_ok());
    }
}

#[test]
fn automatic_origin_uses_public_host_and_only_trusted_scheme() {
    let app = Service::new(
        None,
        None,
        Some((localhost(), 1)),
        false,
        limits::Limits::load(|_| None).unwrap(),
    );
    let direct: IpAddr = "127.0.0.2".parse().unwrap();
    let mut h = headers();
    h.insert(header::HOST, "localhost:5173".parse().unwrap());
    assert_eq!(app.client(&h, direct), Ok(direct));
    h.insert(header::HOST, "localhost:5174".parse().unwrap());
    assert_eq!(app.client(&h, direct), Err(StatusCode::FORBIDDEN));
    h.insert(header::HOST, "Chat.Example.org:443".parse().unwrap());
    h.insert(header::ORIGIN, "https://chat.example.org".parse().unwrap());
    h.insert("x-forwarded-for", "192.0.2.5".parse().unwrap());
    assert_eq!(app.client(&h, localhost()), Err(StatusCode::FORBIDDEN));
    h.insert("x-forwarded-proto", "https".parse().unwrap());
    assert_eq!(app.client(&h, direct), Err(StatusCode::FORBIDDEN));
    assert_eq!(
        app.client(&h, localhost()),
        Ok("192.0.2.5".parse().unwrap())
    );
    h.insert(header::HOST, "chat.example.org:8443".parse().unwrap());
    assert_eq!(app.client(&h, localhost()), Err(StatusCode::FORBIDDEN));
    h.insert(
        header::ORIGIN,
        "https://chat.example.org:8443".parse().unwrap(),
    );
    assert!(app.client(&h, localhost()).is_ok());
    for (key, value) in [
        ("origin", "null"),
        ("host", "chat.example.org:8443"),
        ("x-forwarded-proto", "https"),
    ] {
        let mut duplicate = h.clone();
        duplicate.append(key, value.parse().unwrap());
        assert_eq!(
            app.client(&duplicate, localhost()),
            Err(StatusCode::FORBIDDEN)
        );
    }
    h.insert("x-forwarded-host", "other.example.org".parse().unwrap());
    for origin in [
        "null",
        "https://other.example.org",
        "http://chat.example.org:8443",
        "https://chat.example.org:8443/path",
        "https://chat.example.org.evil:8443",
    ] {
        h.insert(header::ORIGIN, origin.parse().unwrap());
        assert_eq!(app.client(&h, localhost()), Err(StatusCode::FORBIDDEN));
    }
    h.remove(header::ORIGIN);
    assert_eq!(app.client(&h, localhost()), Err(StatusCode::FORBIDDEN));
}

#[test]
fn explicit_origin_is_a_single_override_not_an_extra_origin() {
    for invalid in [
        "",
        "*",
        "null",
        "http://chat.example.org",
        "https://site:bad",
        "https://a@b",
        "https://site/",
        "https://site?x",
        "https://site#x",
        "https://site:70000",
    ] {
        assert!(origin::configured(invalid).is_none(), "{invalid}");
    }
    let pinned = origin::configured("https://CHAT.example.org:443").unwrap();
    let mut h = headers();
    h.insert(header::HOST, "localhost:5173".parse().unwrap());
    assert!(!origin::allows(&h, Some(&pinned), false));
    h.insert(header::ORIGIN, "https://chat.example.org".parse().unwrap());
    assert!(origin::allows(&h, Some(&pinned), false));
    h.append(header::ORIGIN, "https://chat.example.org".parse().unwrap());
    assert!(!origin::allows(&h, Some(&pinned), false));
    assert_eq!(
        origin::configured("http://[::1]:5173").unwrap(),
        "http://[::1]:5173"
    );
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
        Some(ORIGIN.parse().unwrap()),
        None,
        Some((localhost(), 2)),
        false,
        limits::Limits::load(|_| None).unwrap(),
    );
    assert_eq!(
        app.client(&h, localhost()).unwrap().to_string(),
        "2001:db8::"
    );
    let direct = "127.0.0.2".parse().unwrap();
    assert_eq!(app.client(&h, direct), Ok(direct));
    let mut quota = HashMap::new();
    for (remote, allowed) in [
        ("2001:db8::1", true),
        ("2001:db8::2", false),
        ("2001:db8:0:1::1", true),
    ] {
        let key = app.client(&h, remote.parse().unwrap()).unwrap();
        assert_eq!(allow_ip(&mut quota, key, 1), allowed);
    }
    assert_eq!(
        app.client(&HeaderMap::new(), direct),
        Err(StatusCode::FORBIDDEN)
    );
}

async fn heartbeat_intervals(f: &Fixture, a: &mut Client, b: &mut Client, count: usize) {
    for _ in 0..count {
        advance(Duration::from_secs(5)).await;
        for client in [&mut *a, &mut *b] {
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
}

#[tokio::test(start_paused = true)]
async fn disconnection_twenty_seconds_before_expiry_cleans_up_at_ttl() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let bound = a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    let paired = b.event("PAIRED").await;
    a.event("PAIRED").await;
    heartbeat_intervals(&f, &mut a, &mut b, 356).await;
    f.leave(&a).await;
    assert_eq!(
        b.event("PEER_OFFLINE").await["graceEndsAt"],
        paired["expiresAt"]
    );
    advance(Duration::from_millis(19_999)).await;
    b.event("PING").await;
    assert!(!f.tx.is_closed());
    advance(Duration::from_millis(1)).await;
    assert_eq!(f.resume(&bound).await.err(), Some("GONE"));
    assert_eq!(b.event("ENDED").await["reason"], "ttl");
    assert!(f.app.registry.lock().unwrap().rooms.is_empty());
}

#[tokio::test(start_paused = true)]
async fn last_three_seconds_cannot_extend_chat() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let bound = a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    let paired = b.event("PAIRED").await;
    a.event("PAIRED").await;
    heartbeat_intervals(&f, &mut a, &mut b, 359).await;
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
