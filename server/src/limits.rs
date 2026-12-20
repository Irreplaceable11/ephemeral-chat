use super::*;
use crate::adaptive::{Level, Policy, Traffic};
use crate::hardware::{Budget, Hardware};
use tokio::sync::Mutex as AsyncMutex;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Shared,
    Dedicated,
}

#[derive(Debug)]
pub struct Limits {
    pub mode: Mode,
    pub budget: Budget,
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
                cores: 2.,
                memory_mib: 4096,
                cpu_limited: false,
                memory_limited: false,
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
        let mode = match get("SERVER_MODE").as_deref() {
            None | Some("shared") => Mode::Shared,
            Some("dedicated") => Mode::Dedicated,
            _ => return Err("SERVER_MODE must be shared or dedicated".into()),
        };
        let (cpu, ram, network) = match mode {
            Mode::Shared => (50, 25, 60),
            Mode::Dedicated => (90, 75, 90),
        };
        // A system quota is already an allocation. Only an explicit percentage
        // should further subdivide that resource.
        let cpu_share = number(
            "CPU_SHARE_PERCENT",
            if host.cpu_limited { 100 } else { cpu },
            100,
        )?;
        let ram_share = number(
            "MEMORY_SHARE_PERCENT",
            if host.memory_limited { 100 } else { ram },
            100,
        )?;
        let network_share = number("BANDWIDTH_SHARE_PERCENT", network, 100)?;
        let budget = Budget {
            cores: host.cores * cpu_share as f64 / 100.,
            memory_mib: (host.memory_mib.saturating_mul(ram_share) / 100).max(1),
        };
        let public_mbps = number("PUBLIC_BANDWIDTH_MBPS", 5, 1000)?;
        let total_kbps = number(
            "RELAY_EGRESS_KBPS",
            public_mbps * 10 * network_share,
            1_000_000,
        )?;
        if get("PUBLIC_BANDWIDTH_MBPS").is_some() && total_kbps > public_mbps * 1000 {
            return Err("RELAY_EGRESS_KBPS exceeds PUBLIC_BANDWIDTH_MBPS".into());
        }
        let adaptive = match get("ADAPTIVE_LIMITS").as_deref() {
            Some("0") => false,
            Some("1") | None => true,
            _ => return Err("ADAPTIVE_LIMITS must be 0 or 1".into()),
        };
        let (file, image, target) = match total_kbps {
            0..9000 => (10, 2, 400),
            9000..18000 => (15, 3, 600),
            18000..45000 => (25, 5, 800),
            _ => (25, 10, 1200),
        };
        let capacity = budget.capacity(mode == Mode::Shared);
        let image_mib = number("MAX_IMAGE_MIB", image, 10)?;
        let limits = Self {
            mode,
            budget,
            public_mbps,
            adaptive,
            workers: number(
                "TOKIO_WORKER_THREADS",
                (budget.cores.ceil() as usize).clamp(1, 256),
                256,
            )?,
            fixed_bulk: get("RELAY_BULK_KBPS").is_some(),
            fixed_target: get("IMAGE_TARGET_KIB").is_some(),
            sockets: number("MAX_SOCKETS", capacity, 100_000)?,
            rooms: number("MAX_ROOMS", capacity, 100_000)?,
            per_ip: number("MAX_SOCKETS_PER_IP", 16, 100_000)?,
            waiting: number("MAX_WAITING_PER_IP", 20, 100_000)?,
            buffer_mib: number("RELAY_BUFFER_MIB", (capacity / 16).max(1), 1024)?,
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
    let mut data = json!({
        "fileMiB": app.limits.file_mib,
        "imageMiB": app.limits.image_mib,
        "targetKiB": policy.target_kib,
        "bulkKbps": policy.bulk_kbps,
        "paused": policy.level == Level::Overloaded,
    });
    if let Some(Value::Object(settings)) = &app.direct {
        data.as_object_mut().unwrap().extend(settings.clone());
    }
    Json(data)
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

#[cfg(test)]
mod tests {
    use super::*;
    fn host(cores: f64, memory_mib: usize) -> Hardware {
        Hardware {
            cores,
            memory_mib,
            cpu_limited: false,
            memory_limited: false,
        }
    }
    fn config(host: Hardware, vars: &[(&str, &str)]) -> Limits {
        Limits::for_host(host, |k| {
            vars.iter()
                .find(|(name, _)| *name == k)
                .map(|(_, v)| v.to_string())
        })
        .unwrap()
    }

    #[test]
    fn shared_scales_and_dedicated_keeps_more_headroom_for_the_relay() {
        for (cores, mib, sockets) in [(1., 2048, 256), (2., 4096, 512), (8., 16384, 2048)] {
            let l = config(host(cores, mib), &[]);
            assert_eq!(l.mode, Mode::Shared);
            assert_eq!((l.budget.cores, l.budget.memory_mib), (cores / 2., mib / 4));
            assert_eq!(
                (l.sockets, l.rooms, l.buffer_mib),
                (sockets, sockets, sockets / 16)
            );
            assert_eq!((l.total_kbps, l.bulk_kbps), (3000, 2333));
            assert_eq!(l.workers, (cores / 2.).ceil() as usize);
        }
        let l = config(host(8., 16384), &[("SERVER_MODE", "dedicated")]);
        assert_eq!(
            (l.budget.cores, l.budget.memory_mib, l.total_kbps),
            (7.2, 12288, 4500)
        );
    }

    #[test]
    fn skip_only_the_resource_with_a_quota() {
        for (cpu_limited, memory_limited, cpu, ram) in [
            (true, false, 2., 1024),
            (false, true, 1., 4096),
            (true, true, 2., 4096),
        ] {
            let l = config(
                Hardware {
                    cpu_limited,
                    memory_limited,
                    ..host(2., 4096)
                },
                &[],
            );
            assert_eq!((l.budget.cores, l.budget.memory_mib), (cpu, ram));
        }
        let limited = Hardware {
            cpu_limited: true,
            memory_limited: true,
            ..host(1.5, 2048)
        };
        let l = config(
            limited,
            &[("CPU_SHARE_PERCENT", "50"), ("MEMORY_SHARE_PERCENT", "50")],
        );
        assert_eq!(
            (l.budget.cores, l.budget.memory_mib, l.workers),
            (0.75, 1024, 1)
        );
    }

    #[test]
    fn custom_shares_and_absolute_overrides() {
        let mut vars = vec![
            ("PUBLIC_BANDWIDTH_MBPS", "20"),
            ("BANDWIDTH_SHARE_PERCENT", "70"),
            ("CPU_SHARE_PERCENT", "60"),
            ("MEMORY_SHARE_PERCENT", "40"),
        ];
        let l = config(host(8., 16384), &vars);
        assert_eq!(
            (l.budget.cores, l.budget.memory_mib, l.total_kbps),
            (4.8, 6553, 14000)
        );
        assert_eq!((l.file_mib, l.image_mib, l.target_kib), (15, 3, 600));
        vars.extend([
            ("RELAY_EGRESS_KBPS", "16500"),
            ("MAX_SOCKETS", "1234"),
            ("MAX_ROOMS", "567"),
            ("RELAY_BUFFER_MIB", "55"),
            ("TOKIO_WORKER_THREADS", "3"),
            ("MAX_FILE_MIB", "9"),
        ]);
        let l = config(host(8., 16384), &vars);
        assert_eq!(
            (
                l.total_kbps,
                l.sockets,
                l.rooms,
                l.buffer_mib,
                l.workers,
                l.file_mib
            ),
            (16500, 1234, 567, 55, 3, 9)
        );
    }
}
