use super::*;
use crate::adaptive::{Level, Policy, Traffic};
use crate::hardware::Hardware;
use tokio::sync::Mutex as AsyncMutex;

#[derive(Debug)]
pub struct Limits {
    pub public_mbps: usize,
    pub adaptive: bool,
    pub workers: usize,
    pub fixed_bulk: bool,
    pub fixed_target: bool,
    pub sockets: usize,
    pub rooms: usize,
    pub per_ip: usize,
    pub waiting: usize,
    pub buffer_mib: usize,
    pub total_kbps: usize,
    pub bulk_kbps: usize,
    pub file_mib: usize,
    pub image_mib: usize,
    pub target_kib: usize,
}

impl Limits {
    #[cfg(test)]
    pub fn load(get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        Self::for_host(
            Hardware {
                cores: 2,
                memory_mib: 4096,
            },
            get,
        )
    }
    pub fn for_host(host: Hardware, get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let number = |key: &str, default: usize, max: usize| {
            let Some(value) = get(key) else {
                return Ok(default);
            };
            value
                .parse::<usize>()
                .ok()
                .filter(|v| (1..=max).contains(v))
                .ok_or_else(|| format!("{key} must be an integer in 1..={max}"))
        };
        let public_mbps = number("PUBLIC_BANDWIDTH_MBPS", 5, 1000)?;
        let total_kbps = number("RELAY_EGRESS_KBPS", public_mbps * 900, 1_000_000)?;
        if get("PUBLIC_BANDWIDTH_MBPS").is_some() && total_kbps > public_mbps * 1000 {
            return Err("RELAY_EGRESS_KBPS exceeds PUBLIC_BANDWIDTH_MBPS".into());
        }
        let adaptive = match get("ADAPTIVE_LIMITS").as_deref() {
            Some("0") => false,
            Some("1") | None => true,
            _ => return Err("ADAPTIVE_LIMITS must be 0 or 1".into()),
        };
        let (file, image, target) = match public_mbps {
            1..=9 => (10, 2, 400),
            10..=19 => (15, 3, 600),
            20..=49 => (25, 5, 800),
            _ => (25, 10, 1200),
        };
        let capacity = host.capacity();
        let image_mib = number("MAX_IMAGE_MIB", image, 10)?;
        let limits = Self {
            public_mbps,
            adaptive,
            workers: number("TOKIO_WORKER_THREADS", host.cores.min(256), 256)?,
            fixed_bulk: get("RELAY_BULK_KBPS").is_some(),
            fixed_target: get("IMAGE_TARGET_KIB").is_some(),
            sockets: number("MAX_SOCKETS", capacity, 100_000)?,
            rooms: number("MAX_ROOMS", capacity, 100_000)?,
            per_ip: number("MAX_SOCKETS_PER_IP", 16, 100_000)?,
            waiting: number("MAX_WAITING_PER_IP", 20, 100_000)?,
            buffer_mib: number("RELAY_BUFFER_MIB", capacity / 16, 1024)?,
            total_kbps,
            bulk_kbps: number("RELAY_BULK_KBPS", (total_kbps * 7 / 9).max(128), total_kbps)?,
            file_mib: number("MAX_FILE_MIB", file, 25)?,
            image_mib,
            target_kib: number("IMAGE_TARGET_KIB", target.min(image_mib * 1024), 10240)?,
        };
        if limits.total_kbps < 128 {
            return Err("RELAY_EGRESS_KBPS must be at least 128".into());
        }
        if limits.bulk_kbps < 128 {
            return Err("RELAY_BULK_KBPS must be at least 128".into());
        }
        if limits.target_kib > limits.image_mib * 1024 {
            return Err("IMAGE_TARGET_KIB exceeds MAX_IMAGE_MIB".into());
        }
        Ok(limits)
    }
}

pub async fn client(State(app): State<App>) -> Json<Value> {
    let policy = app.egress.policy();
    Json(json!({
        "fileMiB": app.limits.file_mib,
        "imageMiB": app.limits.image_mib,
        "targetKiB": policy.target_kib,
        "bulkKbps": policy.bulk_kbps,
        "paused": policy.level == Level::Overloaded,
    }))
}

// One FIFO waiter per writing socket. Allow one frame of burst after idle.
struct Bucket {
    next: AsyncMutex<Instant>,
}
impl Bucket {
    fn new() -> Self {
        Self {
            next: AsyncMutex::new(Instant::now()),
        }
    }
    async fn take(&self, bytes: usize, rate: impl FnOnce() -> usize) {
        let mut next = self.next.lock().await;
        let bytes_per_sec = rate() as u64 * 125;
        let cost =
            |n: usize| Duration::from_nanos((n as u64 * 1_000_000_000).div_ceil(bytes_per_sec));
        let finish = (*next).max(Instant::now()) + cost(bytes);
        let credit = cost(BINARY);
        if finish > Instant::now() + credit {
            tokio::time::sleep_until(finish - credit).await;
        }
        *next = finish;
    }
}

pub struct Egress {
    total: Bucket,
    bulk: Bucket,
    total_kbps: usize,
    pub traffic: Traffic,
    policy: Mutex<Policy>,
}
impl Egress {
    pub fn new(limits: &Limits) -> Self {
        Self {
            total: Bucket::new(),
            bulk: Bucket::new(),
            total_kbps: limits.total_kbps,
            traffic: Traffic::default(),
            policy: Mutex::new(Policy::new(limits, Level::Normal)),
        }
    }
    pub fn policy(&self) -> Policy {
        *self.policy.lock().unwrap()
    }
    pub fn set_policy(&self, policy: Policy) {
        *self.policy.lock().unwrap() = policy;
    }
    pub async fn take(&self, bytes: usize) {
        // The relay cannot distinguish encrypted text from attachment chunks.
        if bytes > 2048 {
            self.bulk.take(bytes, || self.policy().bulk_kbps).await;
        }
        self.total.take(bytes, || self.total_kbps).await;
    }
}
