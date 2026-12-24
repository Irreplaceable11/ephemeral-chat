use super::*;
use axum::{body::Bytes, extract::ws::Message};
use sha2::{Digest, Sha256};
use socket::{Link, Packet, Request};
use std::collections::VecDeque;
use subtle::ConstantTimeEq;
use tokio::sync::OwnedSemaphorePermit;

const HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(30);
// Allow several round trips, then accept the next backoff retry. A lone
// duplicate RESUME must neither disconnect a client nor arm a future takeover.
const RESUME_PROBE_WAIT: Duration = Duration::from_millis(2500);
const RESUME_PROBE_WINDOW: Duration = Duration::from_secs(12);
fn ping_interval(link: &Link) -> Duration {
    // Legacy clients give up after only 12 seconds of silence.
    Duration::from_secs(if link.text_retry { 10 } else { 5 })
}

pub enum Command {
    Check(oneshot::Sender<bool>),
    Attach {
        ip: IpAddr,
        request: Request,
        link: Link,
        answer: oneshot::Sender<Result<(), &'static str>>,
    },
    Control(u64, Option<Request>),
    Binary(u64, Bytes, OwnedSemaphorePermit),
    Leave(u64),
}
#[derive(Default)]
struct Seat {
    last_policy: Option<adaptive::Policy>,
    link: Option<Link>,
    resume: Option<String>,
    grace: Option<Instant>,
    ping: Option<Instant>,
    timeout: Option<Instant>,
    probes: VecDeque<String>,
    resume_probe: Option<Instant>,
}
impl Seat {
    fn connect(&mut self, link: Link, now: Instant) {
        *self = Self {
            ping: Some(now + ping_interval(&link)),
            link: Some(link),
            resume: Some(token()),
            timeout: Some(now + HEARTBEAT_TIMEOUT),
            ..Self::default()
        };
    }
}
pub struct Room {
    waiting: Option<Slot>,
    app: App,
    id: String,
    ticket: Option<String>,
    invite: Option<String>,
    verifier: [u8; 32],
    expires: Instant,
    seats: [Seat; 2],
    epoch: u64,
    failures: Counter,
    changes: VecDeque<Instant>,
}
fn same(stored: &Option<String>, given: &str) -> bool {
    stored
        .as_deref()
        .is_some_and(|s| bool::from(s.as_bytes().ct_eq(given.as_bytes())))
}
impl Room {
    pub fn new(
        app: App,
        id: String,
        ticket: String,
        invite: String,
        verifier: [u8; 32],
        expires: Instant,
        waiting: Slot,
    ) -> Self {
        Self {
            app,
            id,
            ticket: Some(ticket),
            waiting: Some(waiting),
            invite: Some(invite),
            verifier,
            expires,
            seats: Default::default(),
            epoch: 0,
            failures: Counter::default(),
            changes: VecDeque::new(),
        }
    }
    fn deadline(&self) -> Instant {
        self.seats
            .iter()
            .flat_map(|s| [s.grace, s.ping, s.timeout])
            .flatten()
            .fold(self.expires, Instant::min)
    }
    fn lookup(&self, id: u64) -> Option<usize> {
        self.seats
            .iter()
            .position(|s| s.link.as_ref().is_some_and(|link| link.id == id))
    }
    fn status(&self, index: usize, event: &str, now: Instant) -> Value {
        let peer = &self.seats[1 - index];
        let mut data = json!({"type":event,"roomId":self.id,"epoch":self.epoch,
            "state":if self.epoch==0{"WAITING"}else{"ACTIVE"},
            "serverNow":self.app.timestamp(now),"expiresAt":self.app.timestamp(self.expires),
            "peerOnline":peer.link.is_some()});
        if matches!(event, "BOUND" | "PAIRED" | "RESUMED") {
            data["role"] = json!(["A", "B"][index]);
        }
        if event == "PAIRED"
            && self.app.direct.is_some()
            && self
                .seats
                .iter()
                .all(|s| s.link.as_ref().is_some_and(|l| l.direct))
        {
            data["direct"] = json!(true);
        }
        if event == "PAIRED"
            && self
                .seats
                .iter()
                .all(|s| s.link.as_ref().is_some_and(|l| l.text_retry))
        {
            data["textRetry"] = json!(true);
            if self
                .seats
                .iter()
                .all(|s| s.link.as_ref().is_some_and(|l| l.text_order))
            {
                data["textOrder"] = json!(true);
            }
        }
        if let Some(grace) = peer.grace {
            data["graceEndsAt"] = json!(self.app.timestamp(grace))
        }
        data
    }
    fn send(&mut self, index: usize, data: Value, now: Instant) {
        if self.seats[index]
            .link
            .as_ref()
            .is_some_and(|link| !link.control(data))
        {
            self.leave(index, now)
        }
    }
    fn leave(&mut self, index: usize, now: Instant) {
        let seat = &mut self.seats[index];
        let Some(link) = seat.link.take() else { return };
        link.current(0);
        let delay = if self.epoch == 0 { 180 } else { 300 };
        seat.grace = Some(self.expires.min(now + Duration::from_secs(delay)));
        seat.ping = None;
        seat.timeout = None;
        seat.resume_probe = None;
        if let Some(peer) = &self.seats[1 - index].link {
            peer.current(0);
            self.send(1 - index, self.status(1 - index, "PEER_OFFLINE", now), now);
        }
    }
    fn attach(
        &mut self,
        ip: IpAddr,
        request: Request,
        link: Link,
        now: Instant,
    ) -> Result<(), &'static str> {
        let (index, event) = match request {
            Request::Bind { creator_ticket } if same(&self.ticket, &creator_ticket) => {
                self.app
                    .registry
                    .lock()
                    .unwrap()
                    .tickets
                    .remove(&creator_ticket);
                self.ticket = None;
                (0, "BOUND")
            }
            Request::Join { invite, join_proof } if same(&self.invite, &invite) => {
                let proof = decode::<32>(&join_proof).ok_or("GONE")?;
                if !bool::from(self.verifier.ct_eq(Sha256::digest(proof).as_slice())) {
                    let ip_ok = allow_ip(&mut self.app.registry.lock().unwrap().failures, ip, 30);
                    return Err(if self.failures.allow(12) && ip_ok {
                        "GONE"
                    } else {
                        "LIMIT"
                    });
                }
                if self.seats[0].link.is_none() {
                    return Err("BUSY");
                }
                self.app
                    .registry
                    .lock()
                    .unwrap()
                    .invitations
                    .remove(&invite);
                self.invite = None;
                self.waiting = None;
                self.expires = now + TTL;
                self.epoch = 1;
                (1, "PAIRED")
            }
            Request::Resume {
                room_id,
                resume_token,
            } if room_id == self.id => {
                let i = self
                    .seats
                    .iter()
                    .position(|s| same(&s.resume, &resume_token))
                    .ok_or("GONE")?;
                let seat = &mut self.seats[i];
                if seat.link.is_some() {
                    if self.epoch == 0 {
                        return Err("BUSY");
                    }
                    match seat.resume_probe.map(|start| now.duration_since(start)) {
                        Some(age) if age < RESUME_PROBE_WAIT => return Err("BUSY"),
                        Some(age) if age <= RESUME_PROBE_WINDOW => self.leave(i, now),
                        _ => {
                            // Wake the regular heartbeat path immediately. Only a
                            // subsequent authenticated retry may replace this link.
                            seat.resume_probe = Some(now);
                            seat.ping = Some(now);
                            return Err("BUSY");
                        }
                    }
                }
                if self.seats[i].grace.is_none_or(|end| end <= now) {
                    return Err("GONE");
                }
                if self.seats[1 - i].link.is_some() {
                    self.changes
                        .retain(|t| now.duration_since(*t) < Duration::from_secs(60));
                    if self.changes.len() >= 6 {
                        return Err("PROTOCOL");
                    }
                    self.changes.push_back(now);
                    self.epoch += 1;
                }
                (i, "RESUMED")
            }
            _ => return Err("GONE"),
        };
        self.seats[index].connect(link, now);
        let mut data = self.status(index, event, now);
        data["resumeToken"] = json!(self.seats[index].resume);
        self.send(index, data, now);
        if self.seats.iter().all(|s| s.link.is_some()) {
            for seat in &self.seats {
                seat.link.as_ref().unwrap().current(self.epoch)
            }
            for i in 0..2 {
                if event != "PAIRED" || i != index {
                    self.send(i, self.status(i, "PAIRED", now), now);
                }
            }
        }
        Ok(())
    }
    fn tick(&mut self, now: Instant) -> Option<&'static str> {
        if now >= self.expires {
            return Some("ttl");
        }
        if self
            .seats
            .iter()
            .any(|s| s.grace.is_some_and(|end| now >= end))
        {
            return Some("disconnect");
        }
        for index in 0..2 {
            let seat = &mut self.seats[index];
            if seat.timeout.is_some_and(|end| now >= end) {
                self.leave(index, now)
            } else if seat.ping.is_some_and(|t| now >= t) {
                let probe = URL.encode(rand::random::<[u8; 16]>());
                // Ignore replies to probes older than the last two heartbeat periods.
                if seat.probes.len() == 3 {
                    seat.probes.pop_front();
                }
                seat.probes.push_back(probe.clone());
                seat.ping = seat.link.as_ref().map(|link| now + ping_interval(link));
                let mut ping = json!({"type":"PING","probeId":probe});
                if seat.link.as_ref().is_some_and(|link| link.live_limits) {
                    let policy = self.app.egress.policy();
                    if seat.last_policy != Some(policy) {
                        ping["bulkKbps"] = json!(policy.bulk_kbps);
                        ping["targetKiB"] = json!(policy.target_kib);
                        ping["paused"] = json!(policy.level == adaptive::Level::Overloaded);
                        seat.last_policy = Some(policy);
                    }
                }
                self.send(index, ping, now)
            }
        }
        None
    }
    fn process(&mut self, command: Command, now: Instant) -> Option<&'static str> {
        match command {
            Command::Check(reply) => {
                let _ = reply.send(self.invite.is_some());
            }
            Command::Attach {
                ip,
                request,
                link,
                answer,
            } => {
                let result = self.attach(ip, request, link, now);
                let _ = answer.send(result);
                if result == Err("PROTOCOL") {
                    return Some("protocol");
                }
            }
            Command::Leave(id) => self.leave(self.lookup(id)?, now),
            Command::Control(id, request) => {
                let index = self.lookup(id)?;
                match request {
                    Some(Request::Ping { probe_id }) => {
                        let mut data = self.status(index, "PONG", now);
                        data["probeId"] = json!(probe_id);
                        self.send(index, data, now)
                    }
                    Some(Request::Pong { probe_id }) => {
                        let seat = &mut self.seats[index];
                        if let Some(pos) = seat.probes.iter().position(|p| p == &probe_id) {
                            seat.probes.drain(..=pos);
                            seat.resume_probe = None;
                            seat.timeout = Some(now + HEARTBEAT_TIMEOUT);
                        }
                    }
                    Some(Request::Destroy {}) => return Some("manual"),
                    _ => return Some("protocol"),
                }
            }
            Command::Binary(id, data, global) => {
                let index = self.lookup(id)?;
                if !(11..=BINARY).contains(&data.len())
                    || data[0] != 2
                    || !(1..=3).contains(&data[1])
                    || self.epoch == 0
                {
                    return Some("protocol");
                }
                let epoch = u64::from_be_bytes(data[2..10].try_into().unwrap());
                if epoch == 0 || epoch > self.epoch {
                    return Some("protocol");
                }
                if epoch != self.epoch {
                    return None;
                }
                let peer = self.seats[1 - index].link.as_ref()?;
                if peer.tx.capacity() == 0 {
                    return self.slow_peer(1 - index, now);
                }
                let Ok(local) = peer
                    .budget
                    .clone()
                    .try_acquire_many_owned(data.len() as u32)
                else {
                    return self.slow_peer(1 - index, now);
                };
                let packet = Packet {
                    queued: now,
                    message: Message::Binary(data),
                    epoch: Some(epoch),
                    permits: Some((local, global)),
                    expires: Some(self.expires),
                };
                if peer.tx.try_send(packet).is_err() {
                    self.leave(1 - index, now)
                }
            }
        }
        None
    }
    fn slow_peer(&mut self, index: usize, now: Instant) -> Option<&'static str> {
        self.leave(index, now);
        None
    }
    pub async fn run(mut self, mut commands: mpsc::Receiver<Command>) {
        let reason = loop {
            let command = tokio::select! {
                _=tokio::time::sleep_until(self.deadline())=>None,
                Some(command)=commands.recv()=>Some(command)
            };
            let now = Instant::now();
            if let Some(reason) = self.tick(now) {
                break reason;
            }
            if let Some(command) = command
                && let Some(reason) = self.process(command, now)
            {
                break reason;
            }
        };
        commands.close();
        {
            let mut registry = self.app.registry.lock().unwrap();
            registry.rooms.remove(&self.id);
            if let Some(invite) = self.invite {
                registry.invitations.remove(&invite);
            }
            if let Some(ticket) = self.ticket {
                registry.tickets.remove(&ticket);
            }
        }
        for seat in self.seats {
            if let Some(link) = seat.link {
                link.current(0);
                link.control(json!({"type":"ENDED","reason":reason}));
            }
        }
    }
}
