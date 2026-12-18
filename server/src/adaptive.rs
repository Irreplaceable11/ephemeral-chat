use super::*;
use hardware::Monitor;
use limits::{Limits, Mode};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Level {
    Idle,
    Normal,
    Busy,
    Overloaded,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Policy {
    pub level: Level,
    pub bulk_kbps: usize,
    pub target_kib: usize,
}

impl Policy {
    pub fn new(limits: &Limits, level: Level) -> Self {
        let (rate, quality) = match level {
            Level::Idle => (42, 10),
            Level::Normal => (35, 8),
            Level::Busy => (25, 5),
            Level::Overloaded => (10, 3),
        };
        let bulk_kbps = if limits.fixed_bulk {
            limits.bulk_kbps
        } else {
            (limits.total_kbps * rate / 45).clamp(128, limits.total_kbps)
        };
        let target_kib = if limits.fixed_target {
            limits.target_kib
        } else {
            (limits.target_kib * quality / 8).min(limits.image_mib * 1024)
        };
        Self {
            level,
            bulk_kbps,
            target_kib,
        }
    }
}

#[derive(Default)]
pub struct Traffic {
    bytes: AtomicU64,
    small_count: AtomicU64,
    small_delay_us: AtomicU64,
}
impl Traffic {
    pub fn sent(&self, bytes: usize, delay: Duration) {
        self.bytes.fetch_add(bytes as u64, Relaxed);
        // Bulk waits are intentional. Measure latency of short records instead.
        if bytes <= 2048 {
            self.small_delay_us
                .fetch_add(delay.as_micros() as u64, Relaxed);
            self.small_count.fetch_add(1, Relaxed);
        }
    }
    fn drain(&self, elapsed: Duration, kbps: usize) -> (f64, u64) {
        let bytes = self.bytes.swap(0, Relaxed);
        let count = self.small_count.swap(0, Relaxed);
        let delay = self.small_delay_us.swap(0, Relaxed);
        (
            bytes as f64 / (elapsed.as_secs_f64() * kbps as f64 * 125.),
            delay / count.max(1) / 1000,
        )
    }
}

#[derive(Debug, Default)]
struct Sample {
    cpu: f64,
    ram: f64,
    queue: f64,
    connections: f64,
    outgoing: f64,
    delay_ms: u64,
}
impl Sample {
    fn level(&self, mode: Mode) -> Level {
        let (busy, overloaded) = match mode {
            Mode::Shared => (0.65, 0.80),
            Mode::Dedicated => (0.80, 0.95),
        };
        let pressure = self.cpu.max(self.ram);
        if pressure >= overloaded || self.queue >= 0.95 || self.delay_ms >= 1000 {
            Level::Overloaded
        } else if pressure >= busy
            || self.queue >= 0.8
            || self.connections >= 0.85
            || self.outgoing >= 0.9
            || self.delay_ms >= 250
        {
            Level::Busy
        } else if self.cpu < 0.35
            && self.ram < 0.65
            && self.queue < 0.1
            && self.connections < 0.3
            && self.outgoing < 0.3
            && self.delay_ms < 50
        {
            Level::Idle
        } else {
            Level::Normal
        }
    }
}

struct Controller {
    level: Level,
    recent: [Level; 3],
    lower: u8,
}
impl Controller {
    fn new() -> Self {
        Self {
            level: Level::Normal,
            recent: [Level::Normal; 3],
            lower: 0,
        }
    }
    fn observe(&mut self, demand: Level) -> Option<Level> {
        self.recent.rotate_left(1);
        self.recent[2] = demand;
        let sustained = *self.recent.iter().min().unwrap();
        self.lower = if demand < self.level {
            self.lower + 1
        } else {
            0
        };
        let next = if sustained > self.level {
            sustained
        } else if self.lower >= 12 {
            match self.level {
                Level::Overloaded => Level::Busy,
                Level::Busy => Level::Normal,
                _ => Level::Idle,
            }
        } else {
            return None;
        };
        if next < self.level {
            self.recent = [next; 3];
        }
        self.lower = 0;
        self.level = next;
        Some(next)
    }
}

pub fn start(app: App, mut monitor: Monitor) {
    if !app.limits.adaptive {
        return;
    }
    // System counters and cgroup files can block. Keep them off the socket runtime.
    std::thread::spawn(move || {
        let mut controller = Controller::new();
        let mut last = Instant::now();
        loop {
            std::thread::sleep(Duration::from_secs(5));
            let (cpu, ram) = monitor.sample(Some(app.limits.budget));
            let (outgoing, delay_ms) = app
                .egress
                .traffic
                .drain(last.elapsed(), app.limits.total_kbps);
            last = Instant::now();
            let sample = Sample {
                cpu,
                ram,
                outgoing,
                delay_ms,
                queue: 1.
                    - app.budget.available_permits() as f64 / (app.limits.buffer_mib << 20) as f64,
                connections: 1.
                    - app.sockets.available_permits() as f64 / app.limits.sockets as f64,
            };
            if let Some(level) = controller.observe(sample.level(app.limits.mode)) {
                let policy = Policy::new(&app.limits, level);
                app.egress.set_policy(policy);
                eprintln!("Relay pressure {sample:.2?} -> {policy:?}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shared_yields_earlier_without_changing_queue_thresholds() {
        for (usage, shared, dedicated) in [
            (0.65, Level::Busy, Level::Normal),
            (0.80, Level::Overloaded, Level::Busy),
            (0.95, Level::Overloaded, Level::Overloaded),
        ] {
            for sample in [
                Sample {
                    cpu: usage,
                    ..Default::default()
                },
                Sample {
                    ram: usage,
                    ..Default::default()
                },
            ] {
                assert_eq!(sample.level(Mode::Shared), shared);
                assert_eq!(sample.level(Mode::Dedicated), dedicated);
            }
        }
        assert_eq!(
            Sample {
                queue: 0.8,
                ..Default::default()
            }
            .level(Mode::Shared),
            Level::Busy
        );
    }
    #[test]
    fn sustained_pressure_and_stepwise_recovery() {
        use Level::*;
        let mut c = Controller::new();
        for level in [Busy, Busy, Normal, Busy, Overloaded] {
            assert_eq!(c.observe(level), None);
        }
        assert_eq!(c.observe(Overloaded), Some(Busy));
        assert_eq!(c.observe(Overloaded), Some(Overloaded));
        for to in [Busy, Normal, Idle] {
            for _ in 0..11 {
                assert_eq!(c.observe(Idle), None);
            }
            assert_eq!(c.observe(Idle), Some(to));
        }
        assert_eq!(c.observe(Normal), None);
        assert_eq!(c.observe(Normal), None);
        assert_eq!(c.observe(Normal), Some(Normal));
    }

    #[test]
    fn measure_short_record_wait_separately_from_bulk() {
        let traffic = Traffic::default();
        traffic.sent(32000, Duration::from_secs(2));
        traffic.sent(500, Duration::from_millis(300));
        assert_eq!(traffic.drain(Duration::from_secs(1), 260), (1., 300));
        assert_eq!(traffic.drain(Duration::from_secs(1), 260), (0., 0));
        assert_eq!(
            Sample {
                delay_ms: 300,
                ..Default::default()
            }
            .level(Mode::Shared),
            Level::Busy
        );
        assert_eq!(
            Sample {
                queue: 0.96,
                ..Default::default()
            }
            .level(Mode::Dedicated),
            Level::Overloaded
        );
    }
}
