mod room;
mod socket;
use axum::{
    Json, Router,
    extract::{ConnectInfo, DefaultBodyLimit, Path, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as URL};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    env,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    sync::{Semaphore, mpsc, oneshot},
    time::Instant,
};
use tower_http::{cors::CorsLayer, set_header::SetResponseHeaderLayer as Header};

const TTL: Duration = Duration::from_secs(1800);
const CONTROL: usize = 4096;
const BINARY: usize = 48 * 1024;
const MAX_ROOMS: usize = 4096;
type Address = mpsc::Sender<room::Command>;
type App = Arc<Service>;
struct Service {
    origin: HeaderValue,
    index: String,
    proxy: Option<(IpAddr, usize)>,
    registry: Mutex<Registry>,
    sockets: Arc<Semaphore>,
    budget: Arc<Semaphore>,
    start: Instant,
    unix: u64,
}
#[derive(Default)]
struct Registry {
    rooms: HashMap<String, Address>,
    invitations: HashMap<String, Address>,
    tickets: HashMap<String, Address>,
    created: HashMap<IpAddr, Counter>,
    failures: HashMap<IpAddr, Counter>,
    global: Counter,
}
#[derive(Default)]
struct Counter {
    start: Option<Instant>,
    count: usize,
}
impl Counter {
    fn fresh(&self) -> bool {
        self.start
            .is_some_and(|s| s.elapsed() < Duration::from_secs(60))
    }
    fn allow(&mut self, max: usize) -> bool {
        if !self.fresh() {
            self.start = Some(Instant::now());
            self.count = 0;
        }
        self.count += 1;
        self.count <= max
    }
}
fn allow_ip(map: &mut HashMap<IpAddr, Counter>, ip: IpAddr, max: usize) -> bool {
    if map.len() >= 16384 && !map.contains_key(&ip) {
        return false;
    }
    map.entry(ip).or_default().allow(max)
}
fn decode<const N: usize>(input: &str) -> Option<[u8; N]> {
    URL.decode(input).ok()?.try_into().ok()
}
fn token() -> String {
    URL.encode(rand::random::<[u8; 32]>())
}
impl Service {
    fn new(origin: HeaderValue, index: String, proxy: Option<(IpAddr, usize)>) -> App {
        Arc::new(Self {
            origin,
            index,
            proxy,
            registry: Mutex::default(),
            sockets: Arc::new(Semaphore::new(2048)),
            budget: Arc::new(Semaphore::new(128 * 1024 * 1024)),
            start: Instant::now(),
            unix: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_millis() as u64,
        })
    }
    fn timestamp(&self, time: Instant) -> u64 {
        self.unix + time.duration_since(self.start).as_millis() as u64
    }
    fn client(&self, headers: &HeaderMap, remote: IpAddr) -> Result<IpAddr, StatusCode> {
        if headers.get(header::ORIGIN) != Some(&self.origin)
            || headers.get_all(header::ORIGIN).iter().count() != 1
        {
            return Err(StatusCode::FORBIDDEN);
        }
        let mut ip = remote;
        if let Some((proxy, hops)) = self.proxy
            && remote == proxy
        {
            ip = headers
                .get_all("x-forwarded-for")
                .iter()
                .filter_map(|h| h.to_str().ok())
                .flat_map(|s| s.split(','))
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .nth(hops - 1)
                .and_then(|s| s.trim().parse().ok())
                .ok_or(StatusCode::BAD_REQUEST)?;
        }
        Ok(match ip.to_canonical() {
            IpAddr::V6(v6) => IpAddr::V6((v6.to_bits() & (!0u128 << 64)).into()),
            v4 => v4,
        })
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Create {
    join_verifier: String,
}
async fn create(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Result<Json<Create>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<Value>, StatusCode> {
    let ip = app.client(&headers, peer.ip())?;
    if env::var("DISABLE_CREATE").as_deref() == Ok("1") {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    }
    let verifier = decode::<32>(&body.map_err(|_| StatusCode::BAD_REQUEST)?.join_verifier)
        .ok_or(StatusCode::BAD_REQUEST)?;
    let mut registry = app.registry.lock().unwrap();
    if registry.rooms.len() >= MAX_ROOMS
        || !allow_ip(&mut registry.created, ip, 10)
        || !registry.global.allow(600)
    {
        return Err(StatusCode::TOO_MANY_REQUESTS);
    }
    let now = Instant::now();
    let id = URL.encode(rand::random::<[u8; 16]>());
    let ticket = token();
    let invite = token();
    let (tx, rx) = mpsc::channel(32);
    registry.rooms.insert(id.clone(), tx.clone());
    registry.invitations.insert(invite.clone(), tx.clone());
    registry.tickets.insert(ticket.clone(), tx);
    let room = room::Room::new(
        app.clone(),
        id.clone(),
        ticket.clone(),
        invite.clone(),
        verifier,
        now + TTL,
    );
    tokio::spawn(room.run(rx));
    Ok(Json(
        json!({"roomId":id,"invite":invite,"creatorTicket":ticket,
        "serverNow":app.timestamp(now),"expiresAt":app.timestamp(now+TTL)}),
    ))
}
async fn invitation(
    State(app): State<App>,
    Path(invite): Path<String>,
    method: Method,
) -> Response {
    if decode::<32>(&invite).is_none() {
        return StatusCode::GONE.into_response();
    }
    let address = app
        .registry
        .lock()
        .unwrap()
        .invitations
        .get(&invite)
        .cloned();
    let Some(address) = address else {
        return StatusCode::GONE.into_response();
    };
    let (tx, rx) = oneshot::channel();
    if address.send(room::Command::Check(tx)).await.is_err() || rx.await != Ok(true) {
        return StatusCode::GONE.into_response();
    }
    if method == Method::HEAD {
        return StatusCode::OK.into_response();
    }
    match tokio::fs::read(&app.index).await {
        Ok(bytes) => Html(bytes).into_response(),
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

#[tokio::main]
async fn main() {
    let addr = env::var("RELAY_ADDR").unwrap_or_else(|_| "127.0.0.1:8787".into());
    let origin = env::var("FRONTEND_ORIGIN").unwrap_or_else(|_| "http://localhost:5173".into());
    assert!(
        origin.starts_with("https://")
            || origin.starts_with("http://localhost:")
            || origin.starts_with("http://127.0.0.1:")
    );
    let index = format!(
        "{}/index.html",
        env::var("WEB_DIST").unwrap_or_else(|_| "../web/dist".into())
    );
    let proxy = env::var("TRUSTED_PROXY").ok().map(|ip| {
        let hops = env::var("PROXY_HOPS")
            .unwrap_or_else(|_| "1".into())
            .parse()
            .expect("invalid PROXY_HOPS");
        assert!(hops > 0);
        (ip.parse().expect("invalid TRUSTED_PROXY"), hops)
    });
    let app = Service::new(origin.parse().unwrap(), index, proxy);
    let service = app.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let mut reg = service.registry.lock().unwrap();
            reg.failures.retain(|_, counter| counter.fresh());
            reg.created.retain(|_, counter| counter.fresh());
        }
    });
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("listen failed");
    axum::serve(
        listener,
        router(app).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    .unwrap();
}
fn router(app: App) -> Router {
    let csp = concat!(
        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; ",
        "worker-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob: data:; ",
        "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; ",
        "require-trusted-types-for 'script'; trusted-types vue room-worker"
    );
    Router::new()
        .route("/v1/rooms", post(create))
        .route("/r/{invite}", get(invitation))
        .route("/v1/ws", get(socket::upgrade))
        .layer(DefaultBodyLimit::max(CONTROL))
        .layer(
            CorsLayer::new()
                .allow_origin(app.origin.clone())
                .allow_methods([Method::POST])
                .allow_headers([header::CONTENT_TYPE]),
        )
        .layer(Header::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store"),
        ))
        .layer(Header::overriding(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        ))
        .layer(Header::overriding(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(Header::overriding(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(csp),
        ))
        .with_state(app)
}

#[cfg(test)]
mod tests;
