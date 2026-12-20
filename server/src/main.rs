mod adaptive;
mod config;
mod hardware;
mod limits;
mod origin;
mod room;
mod socket;
mod stun;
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
const MAX_IPS: usize = 16384;
type Address = mpsc::Sender<room::Command>;
type App = Arc<Service>;
struct Service {
    direct: Option<Value>,
    disable_create: bool,
    limits: limits::Limits,
    egress: limits::Egress,
    origin: Option<HeaderValue>,
    index: Option<String>,
    connections: Quota,
    waiting: Quota,
    proxy: Option<(IpAddr, usize)>,
    registry: Mutex<Registry>,
    sockets: Arc<Semaphore>,
    budget: Arc<Semaphore>,
    start: Instant,
    unix: u64,
}
#[derive(Default)]
struct Quota(Arc<Mutex<HashMap<IpAddr, usize>>>);
struct Slot {
    counts: Arc<Mutex<HashMap<IpAddr, usize>>>,
    ip: IpAddr,
}
impl Quota {
    fn take(&self, ip: IpAddr, max: usize) -> Result<Slot, StatusCode> {
        let mut counts = self.0.lock().unwrap();
        let count = counts.entry(ip).or_default();
        if *count >= max {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        *count += 1;
        Ok(Slot {
            counts: self.0.clone(),
            ip,
        })
    }
}
impl Drop for Slot {
    fn drop(&mut self) {
        let mut counts = self.counts.lock().unwrap();
        let count = counts.get_mut(&self.ip).unwrap();
        *count -= 1;
        if *count == 0 {
            counts.remove(&self.ip);
        }
    }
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
impl Registry {
    fn prune_rates(&mut self) -> (usize, usize) {
        self.failures.retain(|_, counter| counter.fresh());
        self.created.retain(|_, counter| counter.fresh());
        (self.created.len(), self.failures.len())
    }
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
    if map.len() >= MAX_IPS && !map.contains_key(&ip) {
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
    fn new(
        origin: Option<HeaderValue>,
        index: Option<String>,
        proxy: Option<(IpAddr, usize)>,
        disable_create: bool,
        limits: limits::Limits,
    ) -> App {
        Arc::new(Self {
            direct: None,
            disable_create,
            origin,
            index,
            connections: Quota::default(),
            waiting: Quota::default(),
            proxy,
            registry: Mutex::default(),
            sockets: Arc::new(Semaphore::new(limits.sockets)),
            budget: Arc::new(Semaphore::new(limits.buffer_mib * 1024 * 1024)),
            egress: limits::Egress::new(&limits),
            limits,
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
        let trusted = self.proxy.filter(|(proxy, _)| *proxy == remote);
        if !origin::allows(headers, self.origin.as_ref(), trusted.is_some()) {
            return Err(StatusCode::FORBIDDEN);
        }
        let mut ip = remote;
        if let Some((_, hops)) = trusted {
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
    if app.disable_create {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    }
    let verifier = decode::<32>(&body.map_err(|_| StatusCode::BAD_REQUEST)?.join_verifier)
        .ok_or(StatusCode::BAD_REQUEST)?;
    let mut registry = app.registry.lock().unwrap();
    let (per_ip, global) = match app.egress.policy().level {
        adaptive::Level::Overloaded => return Err(StatusCode::TOO_MANY_REQUESTS),
        adaptive::Level::Busy => (5, 300),
        _ => (10, 600),
    };
    if registry.rooms.len() >= app.limits.rooms || !allow_ip(&mut registry.created, ip, per_ip) {
        return Err(StatusCode::TOO_MANY_REQUESTS);
    }
    let waiting = app.waiting.take(ip, app.limits.waiting)?;
    if !registry.global.allow(global) {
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
        waiting,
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
    let Some(path) = &app.index else {
        return StatusCode::NOT_FOUND.into_response();
    };
    match tokio::fs::read(path).await {
        Ok(bytes) => Html(bytes).into_response(),
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

fn main() {
    let config = config::Config::load().unwrap_or_else(|err| {
        eprintln!("{err}");
        std::process::exit(2);
    });
    let (monitor, hardware) = hardware::Monitor::detect();
    let limits = limits::Limits::for_host(hardware, |key| config.get(key))
        .unwrap_or_else(|err| panic!("Invalid relay configuration: {err}"));
    eprintln!(
        "Relay {hardware:?} public={} Mbps {limits:?}",
        limits.public_mbps
    );
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(limits.workers)
        .enable_all()
        .build()
        .expect("failed to start Tokio")
        .block_on(serve(limits, monitor, config));
}
async fn serve(limits: limits::Limits, monitor: hardware::Monitor, config: config::Config) {
    let addr = config
        .get("RELAY_ADDR")
        .unwrap_or_else(|| "127.0.0.1:8787".into());
    let origin = config.get("FRONTEND_ORIGIN").map(|value| {
        origin::configured(&value)
            .expect("invalid FRONTEND_ORIGIN: use https://host[:port] without a path, or unset it for same-origin checks")
    });
    let index = config
        .get("WEB_DIST")
        .filter(|s| !s.trim().is_empty())
        .map(|dir| format!("{dir}/index.html"));
    let proxy = config.get("TRUSTED_PROXY").map(|ip| {
        let hops = config
            .get("PROXY_HOPS")
            .unwrap_or_else(|| "1".into())
            .parse()
            .expect("invalid PROXY_HOPS");
        assert!(hops > 0);
        (ip.parse().expect("invalid TRUSTED_PROXY"), hops)
    });
    let disable_create = config.get("DISABLE_CREATE").as_deref() == Some("1");
    let mut app = Service::new(origin, index, proxy, disable_create, limits);
    Arc::get_mut(&mut app).unwrap().direct = stun::start(&config);
    adaptive::start(app.clone(), monitor);
    let service = app.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(5)).await;
            let usage = service.registry.lock().unwrap().prune_rates();
            if usage.0.max(usage.1) >= MAX_IPS * 9 / 10 {
                eprintln!(
                    "IP rate tables near capacity: created={} failures={} limit={MAX_IPS}",
                    usage.0, usage.1
                );
            }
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
    let mut cors = CorsLayer::new();
    if let Some(origin) = &app.origin {
        cors = cors
            .allow_origin(origin.clone())
            .allow_methods([Method::POST])
            .allow_headers([header::CONTENT_TYPE]);
    }
    Router::new()
        .route("/v1/limits", get(limits::client))
        .route("/v1/rooms", post(create))
        .route("/r/{invite}", get(invitation))
        .route("/v1/ws", get(socket::upgrade))
        .layer(DefaultBodyLimit::max(CONTROL))
        .layer(cors)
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
