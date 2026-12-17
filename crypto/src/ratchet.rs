use super::*;
use aes_gcm::{
    Aes256Gcm, KeyInit,
    aead::{Aead, Payload},
};
use hmac::{Hmac, Mac};
use x25519_dalek::{PublicKey, StaticSecret};

#[derive(Clone)]
pub(super) struct Ratchet {
    root: Key,
    local: StaticSecret,
    receiver: pq::Receiver,
    pending_ct: Vec<u8>,
    remote: Option<Bytes>,
    send: Option<Key>,
    recv: Option<Key>,
    ns: u32,
    nr: u32,
    pn: u32,
    remote_pn: u32,
}

fn next(ck: &Key, label: u8) -> Key {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(&ck[..]).unwrap();
    mac.update(&[label]);
    Key::new(mac.finalize().into_bytes().into())
}

fn record(
    c: &Bytes,
    ck: &Key,
    dir: u8,
    header: &[u8],
    data: &[u8],
    encrypt: bool,
) -> Result<Vec<u8>> {
    let mk = next(ck, 1);
    let e = derive::<44>(c, &mk, b"room-v2/record");
    let cipher = Aes256Gcm::new((&e[..32]).into());
    let nonce = (&e[32..]).into();
    let aad = [&c[..], &[dir], header].concat();
    let payload = Payload {
        msg: data,
        aad: &aad,
    };
    if encrypt {
        cipher.encrypt(nonce, payload)
    } else {
        cipher.decrypt(nonce, payload)
    }
    .map_err(|_| ERROR)
}

impl Ratchet {
    pub fn new(
        root: Key,
        local: StaticSecret,
        receiver: pq::Receiver,
        remote: Option<(Bytes, &[u8])>,
    ) -> Result<Self> {
        let mut r = Self {
            root,
            local,
            receiver,
            pending_ct: Vec::new(),
            remote: remote.map(|(pk, _)| pk),
            send: None,
            recv: None,
            ns: 0,
            nr: 0,
            pn: 0,
            remote_pn: 0,
        };
        if let Some((pk, ek)) = remote {
            r.start_send(pk, ek)?;
        }
        Ok(r)
    }

    fn start_send(&mut self, pk: Bytes, ek: &[u8]) -> Result<()> {
        let (ct, kem) = pq::encapsulate(ek)?;
        self.pending_ct = ct;
        self.send = Some(self.advance(pk, &kem)?);
        Ok(())
    }

    fn advance(&mut self, pk: Bytes, kem: &Bytes) -> Result<Key> {
        let dh = self.local.diffie_hellman(&PublicKey::from(pk));
        ensure(dh.was_contributory())?;
        let mixed = hybrid(dh.as_bytes(), kem, &self.root);
        let material = derive::<64>(&self.root, &mixed, b"room-v2/rk");
        self.root.copy_from_slice(&material[..32]);
        Ok(Key::new(material[32..].try_into().unwrap()))
    }

    pub fn seal(&mut self, c: &Bytes, dir: u8, mut frame: Vec<u8>, msg: &[u8]) -> Result<Vec<u8>> {
        ensure(self.ns < u32::MAX && (1..=MAX - 66).contains(&msg.len()))?;
        frame.extend(PublicKey::from(&self.local).as_bytes());
        frame.extend(self.pn.to_be_bytes());
        frame.extend(self.ns.to_be_bytes());
        if self.ns == 0 {
            ensure(self.pending_ct.len() == pq::CT)?;
            frame.append(&mut self.pending_ct);
            frame.extend(self.receiver.public());
            ensure(frame.len() + msg.len() + 16 <= MAX)?;
        }
        let ck = self.send.as_ref().ok_or(ERROR)?;
        frame.extend(record(c, ck, dir, &frame, msg, true)?);
        self.send = Some(next(ck, 2));
        self.ns += 1;
        Ok(frame)
    }

    // Work on a candidate. The caller commits it only after the plaintext gate.
    pub fn open(&self, c: &Bytes, dir: u8, frame: &[u8]) -> Result<(Self, Vec<u8>)> {
        ensure((67..=MAX).contains(&frame.len()))?;
        let pk: Bytes = frame[10..42].try_into().unwrap();
        let pn = u32::from_be_bytes(frame[42..46].try_into().unwrap());
        let n = u32::from_be_bytes(frame[46..50].try_into().unwrap());
        ensure(n < u32::MAX)?;
        let mut r = self.clone();
        let mut header = 50;
        if self.remote == Some(pk) {
            ensure(n == self.nr && pn == self.remote_pn)?;
        } else {
            ensure(n == 0 && pn == self.nr)?;
            r.pn = self.ns;
            r.ns = 0;
            r.nr = 0;
            r.remote = Some(pk);
            r.remote_pn = pn;
            header += pq::CT + pq::EK;
            ensure(frame.len() >= header + 17)?;
            let (ct, ek) = frame[50..header].split_at(pq::CT);
            let kem = r.receiver.open(ct)?;
            r.recv = Some(r.advance(pk, &kem)?);
            r.local = fresh_dh()?;
            r.receiver = pq::Receiver::generate();
            r.start_send(pk, ek)?;
        }
        let ck = r.recv.as_ref().ok_or(ERROR)?;
        let msg = record(c, ck, dir, &frame[..header], &frame[header..], false)?;
        r.recv = Some(next(ck, 2));
        r.nr += 1;
        Ok((r, msg))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reference_records() {
        let vectors: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../docs/record-v2.json")).unwrap();
        let mut ck = Key::new(std::array::from_fn(|i| (i + 32) as u8));
        for v in vectors {
            let bytes = |k: &str| hex::decode(v[k].as_str().unwrap()).unwrap();
            let c = bytes("C").try_into().unwrap();
            let mk = next(&ck, 1);
            assert_eq!(&mk[..], bytes("MK"));
            let e = derive::<44>(&c, &mk, b"room-v2/record");
            assert_eq!(&e[..32], bytes("key"));
            assert_eq!(&e[32..], bytes("nonce"));
            let header = &bytes("AAD")[33..];
            let plain = bytes("plaintext");
            let mut ct = record(&c, &ck, 0, header, &plain, true).unwrap();
            assert_eq!(ct, bytes("ciphertextTag"));
            assert_eq!([header, &ct].concat(), bytes("frame"));
            assert_eq!(record(&c, &ck, 0, header, &ct, false).unwrap(), plain);
            assert!(record(&c, &ck, 1, header, &ct, false).is_err());
            *ct.last_mut().unwrap() ^= 1;
            assert!(record(&c, &ck, 0, header, &ct, false).is_err());
            ck = next(&ck, 2);
            assert_eq!(&ck[..], bytes("nextCK"));
        }
    }
}
