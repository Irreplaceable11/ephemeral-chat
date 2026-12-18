use std::{fs, path::PathBuf, time::Instant};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};

#[derive(Clone, Copy, Debug)]
pub struct Hardware {
    pub cores: f64,
    pub memory_mib: usize,
    pub cpu_limited: bool,
    pub memory_limited: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct Budget {
    pub cores: f64,
    pub memory_mib: usize,
}

impl Budget {
    pub fn capacity(self, shared: bool) -> usize {
        let kib_per_socket = if shared { 2048 } else { 1536 };
        let by_memory = self.memory_mib.saturating_mul(1024) / kib_per_socket;
        ((self.cores * 1024.) as usize)
            .min(by_memory)
            .clamp(2, 8192)
    }
}

fn read(dir: &std::path::Path, file: &str) -> Option<String> {
    fs::read_to_string(dir.join(file)).ok()
}

fn value(text: &str, key: &str) -> Option<u64> {
    text.lines().find_map(|line| {
        let (name, n) = line.split_once(' ')?;
        if name == key {
            n.trim().parse().ok()
        } else {
            None
        }
    })
}

fn quota(text: &str) -> Option<f64> {
    let mut parts = text.split_whitespace();
    let q = parts.next()?.parse::<u64>().ok()?;
    let period = parts.next()?.parse::<u64>().ok()?;
    (q > 0 && period > 0).then(|| q as f64 / period as f64)
}

// Follow visible cgroup v2 ancestors. A container namespace may expose just "/".
fn groups() -> Vec<PathBuf> {
    if !cfg!(target_os = "linux") {
        return vec![];
    }
    let root = std::path::Path::new("/sys/fs/cgroup");
    let membership = fs::read_to_string("/proc/self/cgroup").unwrap_or_default();
    let Some(path) = membership
        .lines()
        .find_map(|line| line.strip_prefix("0::/"))
    else {
        return vec![];
    };
    let mut dirs = vec![root.to_owned()];
    for component in path.split('/').filter(|s| !s.is_empty()) {
        if matches!(component, "." | "..") {
            break;
        }
        let dir = dirs.last().unwrap().join(component);
        if !dir.is_dir() {
            break;
        }
        dirs.push(dir);
    }
    dirs
}

struct Group {
    dir: PathBuf,
    cores: Option<f64>,
    memory: Option<u64>,
    previous: Option<u64>,
}

impl Group {
    fn new(dir: PathBuf) -> Self {
        let cores = read(&dir, "cpu.max").and_then(|s| quota(&s));
        let memory = read(&dir, "memory.max").and_then(|s| s.trim().parse().ok());
        Self {
            dir,
            cores,
            memory,
            previous: None,
        }
    }
    fn pressure(&mut self, elapsed: f64) -> (f64, f64) {
        let mut cpu = 0.;
        let mut memory = 0.;
        if let Some(cores) = self.cores
            && let Some(usage) = read(&self.dir, "cpu.stat").and_then(|s| value(&s, "usage_usec"))
            && let Some(old) = self.previous.replace(usage)
            && elapsed > 0.
        {
            cpu = usage.saturating_sub(old) as f64 / (elapsed * cores * 1e6);
        }
        if let Some(max) = self.memory.filter(|m| *m > 0)
            && let Some(used) =
                read(&self.dir, "memory.current").and_then(|s| s.trim().parse::<u64>().ok())
        {
            let cache = read(&self.dir, "memory.stat")
                .and_then(|s| value(&s, "inactive_file"))
                .unwrap_or(0);
            memory = used.saturating_sub(cache) as f64 / max as f64;
        }
        (cpu, memory)
    }
}

pub struct Monitor {
    system: System,
    groups: Vec<Group>,
    last: Instant,
}

impl Monitor {
    pub fn detect() -> (Self, Hardware) {
        let mut monitor = Self {
            system: System::new(),
            groups: groups().into_iter().map(Group::new).collect(),
            last: Instant::now(),
        };
        monitor.sample(None);
        let available = std::thread::available_parallelism().ok().map(usize::from);
        let logical = monitor.system.cpus().len();
        let mut cores = available.unwrap_or(1) as f64;
        let mut cpu_limited = available.is_some_and(|n| n < logical);
        let mut memory_limited = false;
        let mut memory = monitor.system.total_memory();
        if memory == 0 {
            eprintln!("RAM detection unavailable, using 2048 MiB for sizing");
            memory = 2048 << 20;
        }
        if monitor.groups.is_empty()
            && let Some(limit) = monitor.system.cgroup_limits()
            && limit.total_memory > 0
            && limit.total_memory < memory
        {
            memory = limit.total_memory;
            memory_limited = true;
        }
        // available_parallelism can round a fractional CPU quota down. Retain
        // the fraction without exceeding the process's Linux affinity mask.
        if monitor.groups.iter().any(|g| g.cores.is_some())
            && let Ok(status) = fs::read_to_string("/proc/self/status")
            && let Some(mask) = status.lines().find_map(|l| l.strip_prefix("Cpus_allowed:"))
        {
            let allowed: u32 = mask
                .chars()
                .filter_map(|c| c.to_digit(16))
                .map(u32::count_ones)
                .sum();
            if allowed > 0 {
                cores = allowed as f64;
            }
        }
        for group in &monitor.groups {
            if let Some(q) = group.cores {
                cores = cores.min(q);
                cpu_limited = true;
            }
            if let Some(bytes) = group.memory {
                memory = memory.min(bytes);
                memory_limited = true;
            }
        }
        (
            monitor,
            Hardware {
                cores,
                memory_mib: (memory >> 20) as usize,
                cpu_limited,
                memory_limited,
            },
        )
    }

    pub fn sample(&mut self, budget: Option<Budget>) -> (f64, f64) {
        let elapsed = self.last.elapsed().as_secs_f64();
        self.last = Instant::now();
        let system = &mut self.system;
        let mut ram = 0f64;
        system.refresh_cpu_usage();
        system.refresh_memory();
        let pid = sysinfo::Pid::from_u32(std::process::id());
        system.refresh_processes_specifics(
            ProcessesToUpdate::Some(&[pid]),
            false,
            ProcessRefreshKind::nothing().with_cpu().with_memory(),
        );
        let mut cpu = system.global_cpu_usage() as f64 / 100.;
        if system.total_memory() > 0 {
            ram = 1. - system.available_memory() as f64 / system.total_memory() as f64;
        }
        if self.groups.is_empty()
            && let Some(c) = system.cgroup_limits()
            && c.total_memory > 0
        {
            ram = ram.max(1. - c.free_memory as f64 / c.total_memory as f64);
        }
        for group in &mut self.groups {
            let (group_cpu, group_ram) = group.pressure(elapsed);
            cpu = cpu.max(group_cpu);
            ram = ram.max(group_ram);
        }
        if let (Some(budget), Some(process)) = (budget, system.process(pid)) {
            cpu = cpu.max(process.cpu_usage() as f64 / (100. * budget.cores));
            ram = ram.max(process.memory() as f64 / (budget.memory_mib as f64 * 1048576.));
        }
        (cpu, ram)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quotas_and_capacity() {
        assert_eq!(quota("max 100000"), None);
        assert_eq!(quota("50000 100000\n"), Some(0.5));
        assert_eq!(quota("100 0"), None);
        assert_eq!(
            value("usage_usec 123\nuser_usec 23", "usage_usec"),
            Some(123)
        );
        for (cores, memory_mib, expected) in [
            (1, 1900, 1024),
            (2, 3900, 2048),
            (4, 8000, 4096),
            (8, 16000, 8192),
            (32, 768, 512),
        ] {
            assert_eq!(
                Budget {
                    cores: cores as f64,
                    memory_mib
                }
                .capacity(false),
                expected
            );
        }
    }
}
