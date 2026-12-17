mod pq;
mod ratchet;
#[cfg(test)]
mod tests;

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use hkdf::Hkdf;
use ratchet::Ratchet;
use sha2::{Digest, Sha256};
use snow::{Builder, HandshakeState, TransportState};
use std::collections::VecDeque;
use wasm_bindgen::prelude::*;
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::{Zeroize, Zeroizing};

type Bytes = [u8; 32];
type Key = Zeroizing<Bytes>;
type Result<T> = std::result::Result<T, &'static str>;
const MAX: usize = 48 * 1024;
const ERROR: &str = "protocol failure";
const PATTERN: &str = "Noise_NNpsk0_25519_ChaChaPoly_SHA256";

fn ensure(ok: bool) -> Result<()> {
    ok.then_some(()).ok_or(ERROR)
}

fn derive<const N: usize>(salt: &Bytes, secret: &Bytes, label: &[u8]) -> Zeroizing<[u8; N]> {
    let mut result = Zeroizing::new([0; N]);
    Hkdf::<Sha256>::new(Some(salt), secret)
        .expand(label, &mut result[..])
        .unwrap();
    result
}

fn random() -> Result<Key> {
    let mut buf = Key::new([0; 32]);
    getrandom::fill(&mut buf[..]).map_err(|_| ERROR)?;
    Ok(buf)
}

fn fresh_dh() -> Result<StaticSecret> {
    Ok(StaticSecret::from(*random()?))
}

fn hybrid(classical: &Bytes, kem: &Bytes, context: &Bytes) -> Key {
    let mut input = Zeroizing::new([0u8; 64]);
    input[..32].copy_from_slice(classical);
    input[32..].copy_from_slice(kem);
    let mut key = Key::new([0; 32]);
    Hkdf::<Sha256>::new(Some(context), &input[..])
        .expand(b"room-v2/hybrid-768", &mut key[..])
        .unwrap();
    key
}

struct Offer {
    dh: StaticSecret,
    bootstrap: pq::Receiver,
    ratchet: pq::Receiver,
}

impl Offer {
    fn encode(&self) -> Vec<u8> {
        let mut data = PublicKey::from(&self.dh).as_bytes().to_vec();
        data.extend(self.bootstrap.public());
        data.extend(self.ratchet.public());
        data
    }
}

enum Phase {
    Initial(Box<HandshakeState>),
    Handshake(Box<HandshakeState>),
    Bootstrap(TransportState, Bytes, Option<Offer>),
    Confirm(Ratchet, String, Key),
    Verified(Ratchet),
    Closed,
}

#[wasm_bindgen]
pub struct Session {
    dir: u8,
    room: [u8; 16],
    epoch: u64,
    p: Vec<u8>,
    c: Bytes,
    phase: Phase,
    sent: bool,
    received: bool,
    outbound: VecDeque<Vec<u8>>,
    code: Option<String>,
    rs: Option<Key>,
}

#[wasm_bindgen]
impl Session {
    #[wasm_bindgen(constructor)]
    pub fn new(dir: u8, room: &[u8], epoch: u64, expires: u64, mut psk: Vec<u8>) -> Result<Self> {
        let session = Self::create(dir, room, epoch, expires, &psk);
        psk.zeroize();
        session
    }

    pub fn start(&mut self) -> Result<()> {
        let Phase::Initial(mut h) = self.take() else {
            return Err(ERROR);
        };
        if self.dir == 0 {
            self.write_handshake(&mut h)?;
        }
        self.phase = Phase::Handshake(h);
        Ok(())
    }

    pub fn pop(&mut self) -> Option<Vec<u8>> {
        self.outbound.pop_front()
    }
    pub fn code(&mut self) -> Option<String> {
        self.code.take()
    }
    pub fn resume(&mut self) -> Option<Vec<u8>> {
        self.rs.take().map(|k| k.to_vec())
    }

    pub fn receive(&mut self, frame: &[u8]) -> Result<Vec<u8>> {
        let phase = self.take();
        ensure((10..=MAX).contains(&frame.len()))?;
        let kind = match &phase {
            Phase::Handshake(_) => 1,
            Phase::Bootstrap(..) => 2,
            Phase::Confirm(..) | Phase::Verified(_) => 3,
            _ => return Err(ERROR),
        };
        ensure(frame[..10] == self.header(kind))?;
        let payload = &frame[10..];
        match phase {
            Phase::Handshake(mut h) => {
                ensure(payload.len() == 48)?;
                ensure(h.read_message(payload, &mut [0; 48]).map_err(|_| ERROR)? == 0)?;
                if self.dir == 1 {
                    self.write_handshake(&mut h)?;
                }
                let hash = h.get_handshake_hash().try_into().map_err(|_| ERROR)?;
                let mut t = h.into_transport_mode().map_err(|_| ERROR)?;
                let b0 = if self.dir == 1 {
                    let offer = Offer {
                        dh: fresh_dh()?,
                        bootstrap: pq::Receiver::generate(),
                        ratchet: pq::Receiver::generate(),
                    };
                    self.bootstrap(&mut t, 0x21, &offer.encode())?;
                    Some(offer)
                } else {
                    None
                };
                self.phase = Phase::Bootstrap(t, hash, b0);
            }
            Phase::Bootstrap(mut t, hash, b0) => {
                let extra = if b0.is_some() { pq::CT } else { 2 * pq::EK };
                ensure(payload.len() == 49 + extra)?;
                let mut buf = Zeroizing::new(vec![0; payload.len()]);
                ensure(t.read_message(payload, &mut buf[..]).map_err(|_| ERROR)? == 33 + extra)?;
                ensure(buf[0] == 0x21 + self.dir)?;
                let value: &Bytes = buf[1..33].try_into().unwrap();
                let extension = &buf[33..33 + extra];
                let (offer, ct, classical, kem, local, receiver, remote) = if let Some(b) = b0 {
                    (
                        b.encode(),
                        extension.to_vec(),
                        Key::new(*value),
                        b.bootstrap.open(extension)?,
                        b.dh,
                        b.ratchet,
                        None,
                    )
                } else {
                    let (ek, next) = extension.split_at(pq::EK);
                    let (ct, kem) = pq::encapsulate(ek)?;
                    let secret = random()?;
                    let mut response = Zeroizing::new(Vec::with_capacity(32 + pq::CT));
                    response.extend_from_slice(&secret[..]);
                    response.extend_from_slice(&ct);
                    self.bootstrap(&mut t, 0x22, &response)?;
                    (
                        buf[1..33 + extra].to_vec(),
                        ct,
                        secret,
                        kem,
                        fresh_dh()?,
                        pq::Receiver::generate(),
                        Some((*value, next)),
                    )
                };
                self.c = Sha256::new()
                    .chain_update(&self.p)
                    .chain_update(hash)
                    .chain_update(offer)
                    .chain_update(ct)
                    .finalize()
                    .into();
                let s = hybrid(&classical, &kem, &self.c);
                let sk = derive(&self.c, &s, b"room-v2/root");
                let rs = derive(&self.c, &s, b"room-v2/resume");
                let digest = Sha256::new()
                    .chain_update(b"room-v2/check")
                    .chain_update(self.c)
                    .chain_update(&s[..])
                    .finalize();
                let (pairs, _) = digest[..16].as_chunks::<2>();
                let code = pairs
                    .iter()
                    .map(|x| format!("{:02X}{:02X}", x[0], x[1]))
                    .collect::<Vec<_>>()
                    .join(" ");
                let mut r = Ratchet::new(sk, local, receiver, remote)?;
                if self.dir == 0 {
                    self.confirm(&mut r)?;
                }
                self.phase = Phase::Confirm(r, code, rs);
            }
            Phase::Confirm(r, code, rs) => {
                let (mut candidate, msg) = r.open(&self.c, 1 - self.dir, frame)?;
                ensure(msg == self.control(1, 1 - self.dir))?;
                if self.dir == 1 {
                    self.confirm(&mut candidate)?;
                }
                self.phase = Phase::Verified(candidate);
                self.code = Some(code);
                self.rs = Some(rs);
            }
            Phase::Verified(r) => {
                let (candidate, msg) = r.open(&self.c, 1 - self.dir, frame)?;
                if msg[0] == 2 {
                    ensure(!self.received && msg == self.control(2, 1 - self.dir))?;
                    self.received = true;
                    self.phase = Phase::Verified(candidate);
                    return Ok(vec![2]);
                }
                ensure(self.sent && self.received && valid_business(&msg))?;
                self.phase = Phase::Verified(candidate);
                return Ok(msg);
            }
            _ => return Err(ERROR),
        }
        Ok(vec![])
    }

    pub fn ready(&mut self) -> Result<Vec<u8>> {
        let Phase::Verified(mut r) = self.take() else {
            return Err(ERROR);
        };
        ensure(!self.sent)?;
        let frame = r.seal(
            &self.c,
            self.dir,
            self.header(3),
            &self.control(2, self.dir),
        )?;
        self.sent = true;
        self.phase = Phase::Verified(r);
        Ok(frame)
    }

    pub fn seal(&mut self, mut msg: Vec<u8>) -> Result<Vec<u8>> {
        let result = self.seal_business(&msg);
        msg.zeroize();
        result
    }
}

fn valid_business(msg: &[u8]) -> bool {
    match msg.first() {
        Some(13) => (22..=32789).contains(&msg.len()),
        Some(3 | 4 | 10..=12 | 14..=16) => msg.len() > 1 && std::str::from_utf8(&msg[1..]).is_ok(),
        _ => false,
    }
}

impl Session {
    fn create(dir: u8, room: &[u8], epoch: u64, expires: u64, psk: &[u8]) -> Result<Self> {
        ensure(dir <= 1 && epoch > 0 && expires > 0 && room.len() == 16 && psk.len() == 32)?;
        let p = [
            b"room-v2/X25519+ML-KEM-768/1".as_slice(),
            room,
            &epoch.to_be_bytes(),
            &expires.to_be_bytes(),
        ]
        .concat();
        let builder = Builder::new(PATTERN.parse().map_err(|_| ERROR)?)
            .prologue(&p)
            .map_err(|_| ERROR)?
            .psk(0, psk.try_into().map_err(|_| ERROR)?)
            .map_err(|_| ERROR)?;
        let h = if dir == 0 {
            builder.build_initiator()
        } else {
            builder.build_responder()
        }
        .map_err(|_| ERROR)?;
        Ok(Self {
            dir,
            room: room.try_into().unwrap(),
            epoch,
            p,
            c: [0; 32],
            phase: Phase::Initial(Box::new(h)),
            sent: false,
            received: false,
            outbound: VecDeque::new(),
            code: None,
            rs: None,
        })
    }

    // Every failing transition drops the old state and leaves this epoch closed.
    fn take(&mut self) -> Phase {
        std::mem::replace(&mut self.phase, Phase::Closed)
    }

    fn seal_business(&mut self, msg: &[u8]) -> Result<Vec<u8>> {
        let Phase::Verified(mut r) = self.take() else {
            return Err(ERROR);
        };
        ensure(self.sent && self.received && valid_business(msg))?;
        let frame = r.seal(&self.c, self.dir, self.header(3), msg)?;
        self.phase = Phase::Verified(r);
        Ok(frame)
    }

    fn header(&self, kind: u8) -> Vec<u8> {
        let mut out = vec![2, kind];
        out.extend(self.epoch.to_be_bytes());
        out
    }

    fn control(&self, kind: u8, dir: u8) -> Vec<u8> {
        let mut msg = vec![kind];
        let role = if dir == 0 { "A" } else { "B" };
        msg.extend(
            format!(
                r#"{{"role":"{}","roomId":"{}","epoch":{},"C":"{}"}}"#,
                role,
                B64.encode(self.room),
                self.epoch,
                B64.encode(self.c)
            )
            .as_bytes(),
        );
        msg
    }

    fn write_handshake(&mut self, h: &mut HandshakeState) -> Result<()> {
        let mut frame = self.header(1);
        frame.resize(58, 0);
        ensure(h.write_message(&[], &mut frame[10..]).map_err(|_| ERROR)? == 48)?;
        self.outbound.push_back(frame);
        Ok(())
    }

    fn bootstrap(&mut self, t: &mut TransportState, tag: u8, data: &[u8]) -> Result<()> {
        let mut msg = Zeroizing::new(vec![0; 1 + data.len()]);
        msg[0] = tag;
        msg[1..].copy_from_slice(data);
        let mut frame = self.header(2);
        frame.resize(27 + data.len(), 0);
        ensure(
            t.write_message(&msg[..], &mut frame[10..])
                .map_err(|_| ERROR)?
                == 17 + data.len(),
        )?;
        self.outbound.push_back(frame);
        Ok(())
    }

    fn confirm(&mut self, r: &mut Ratchet) -> Result<()> {
        let frame = r.seal(
            &self.c,
            self.dir,
            self.header(3),
            &self.control(1, self.dir),
        )?;
        self.outbound.push_back(frame);
        Ok(())
    }
}
