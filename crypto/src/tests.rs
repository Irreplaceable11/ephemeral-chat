use super::*;

// https://github.com/centromere/cacophony/blob/master/vectors/cacophony.txt
#[test]
fn cacophony_nnpsk0() {
    let key: Bytes =
        hex::decode("54686973206973206d7920417573747269616e20706572737065637469766521")
            .unwrap()
            .try_into()
            .unwrap();
    let make = |secret: &str, initiator: bool| {
        let sk = hex::decode(secret).unwrap();
        let builder = Builder::new(PATTERN.parse().unwrap())
            .prologue(b"John Galt")
            .unwrap()
            .psk(0, &key)
            .unwrap()
            .fixed_ephemeral_key_for_testing_only(&sk);
        if initiator {
            builder.build_initiator()
        } else {
            builder.build_responder()
        }
        .unwrap()
    };
    let mut a = make(
        "893e28b9dc6ca8d611ab664754b8ceb7bac5117349a4439a6b0569da977c464a",
        true,
    );
    let mut b = make(
        "bbdb4cdbd309f1a1f2e1456967fe288cadd6f712d65dc7b7793d5e63da6b375b",
        false,
    );
    let exchange =
        |tx: &mut HandshakeState, rx: &mut HandshakeState, msg: &[u8], expected: &str| {
            let mut buf = [0; 128];
            let size = tx.write_message(msg, &mut buf).unwrap();
            assert_eq!(hex::encode(&buf[..size]), expected);
            let mut clear = [0; 128];
            let n = rx.read_message(&buf[..size], &mut clear).unwrap();
            assert_eq!(msg, &clear[..n]);
        };
    exchange(
        &mut a,
        &mut b,
        b"Ludwig von Mises",
        "ca35def5ae56cec33dc2036731ab14896bc4c75dbb07a61f879f8e3afa4c794479b962b8aff8485742ac32f905ba45369e2465fb59e138a93d67a0d1266b6a54",
    );
    exchange(
        &mut b,
        &mut a,
        b"Murray Rothbard",
        "95ebc60d2b1fa672c1f46a8aa265ef51bfe38e7ccb39ec5be34069f144808843d6062704d5a9c422a8e834423f8c1feada7e8d0d910a1a2cd030fb584221e3",
    );
    assert_eq!(a.get_handshake_hash(), b.get_handshake_hash());
    assert_eq!(
        hex::encode(a.get_handshake_hash()),
        "f4d03dc34495c95729ea6de9e1b59004b59733102488b3e24bc441e0be208eaf"
    );
}

fn pair(psk: Vec<u8>, epoch: u64) -> (Session, Session) {
    let mut a = Session::new(0, &[1; 16], epoch, 100, psk.clone()).unwrap();
    let mut b = Session::new(1, &[1; 16], epoch, 100, psk).unwrap();
    a.start().unwrap();
    b.start().unwrap();
    assert!(b.pop().is_none());
    b.receive(&a.pop().unwrap()).unwrap();
    a.receive(&b.pop().unwrap()).unwrap();
    a.receive(&b.pop().unwrap()).unwrap();
    b.receive(&a.pop().unwrap()).unwrap();
    let f = a.pop().unwrap();
    assert_eq!(&f[42..50], &[0; 8]);
    b.receive(&f).unwrap();
    let g = b.pop().unwrap();
    assert_eq!(&g[42..50], &[0; 8]);
    a.receive(&g).unwrap();
    assert_eq!(a.code, b.code);
    assert_eq!(a.code.as_ref().unwrap().len(), 39);
    assert_eq!(a.rs, b.rs);
    (a, b)
}

fn ready(crossed: bool) -> (Session, Session) {
    let (mut a, mut b) = pair(vec![2; 32], 1);
    let f = a.ready().unwrap();
    assert_eq!(&f[42..50], &[0, 0, 0, 1, 0, 0, 0, 0]);
    if !crossed {
        assert_eq!(b.receive(&f).unwrap(), [2]);
    }
    let g = b.ready().unwrap();
    if crossed {
        assert_eq!(&g[42..50], &[0, 0, 0, 0, 0, 0, 0, 1]);
        assert_eq!(b.receive(&f).unwrap(), [2]);
    } else {
        assert_eq!(&g[42..50], &[0, 0, 0, 1, 0, 0, 0, 0]);
    }
    assert_eq!(a.receive(&g).unwrap(), [2]);
    (a, b)
}

#[test]
fn ready_order_and_simultaneous_messages() {
    for crossed in [true, false] {
        let (mut a, mut b) = ready(crossed);
        let text = b"\x03{\"text\":\"ok\"}";
        let mut chunk = vec![13; 32789];
        for i in 0..5 {
            chunk[500] = i;
            let f = a.seal(text.to_vec()).unwrap();
            let g = b.seal(chunk.clone()).unwrap();
            assert_eq!(a.receive(&g).unwrap(), chunk);
            assert_eq!(b.receive(&f).unwrap(), text);
        }
    }
}

#[test]
fn confirm_and_ready_gate() {
    let (mut a, mut b) = pair(vec![2; 32], 1);
    b.receive(&a.ready().unwrap()).unwrap();
    assert!(a.seal(vec![3, 123, 125]).is_err());
    assert!(b.seal(vec![3, 123, 125]).is_err());
    let (mut a, mut b) = pair(vec![2; 32], 1);
    let f = a.ready().unwrap();
    b.receive(&f).unwrap();
    assert!(b.receive(&f).is_err());
    assert!(a.ready().is_err());
}

#[test]
fn tampering_replay_and_gaps_close_epoch() {
    for offset in [0, 1, 9, 10, 45, 49, 50, 68] {
        let (mut a, mut b) = ready(true);
        let f = a.seal(vec![3, 123, 125]).unwrap();
        let mut bad = f.clone();
        bad[offset] ^= 1;
        assert!(b.receive(&bad).is_err());
        assert!(b.receive(&f).is_err());
    }
    let (mut a, mut b) = ready(false);
    let f = a.seal(vec![3, 123, 125]).unwrap();
    b.receive(&f).unwrap();
    assert!(b.receive(&f).is_err());
    let (mut a, mut b) = ready(true);
    let _dropped = a.seal(vec![3, 123, 125]).unwrap();
    assert!(b.receive(&a.seal(vec![3, 123, 125]).unwrap()).is_err());
}

#[test]
fn binding_and_wrong_psk() {
    for (dir, room, epoch, expiry, psk) in [
        (0, 1, 1, 100, 2),
        (1, 0, 1, 100, 2),
        (1, 1, 2, 100, 2),
        (1, 1, 1, 101, 2),
        (1, 1, 1, 100, 3),
    ] {
        let mut a = Session::new(0, &[1; 16], 1, 100, vec![2; 32]).unwrap();
        let mut b = Session::new(dir, &[room; 16], epoch, expiry, vec![psk; 32]).unwrap();
        a.start().unwrap();
        b.start().unwrap();
        assert!(b.receive(&a.pop().unwrap()).is_err());
        assert!(b.code().is_none());
        assert!(b.resume().is_none());
    }
}

#[test]
fn reject_classical_prologue() {
    let legacy = [
        b"room-v2".as_slice(),
        &[1; 16],
        &1u64.to_be_bytes(),
        &100u64.to_be_bytes(),
    ]
    .concat();
    let mut h = Builder::new(PATTERN.parse().unwrap())
        .prologue(&legacy)
        .unwrap()
        .psk(0, &[2; 32])
        .unwrap()
        .build_initiator()
        .unwrap();
    let mut a = Session::new(0, &[1; 16], 1, 100, vec![2; 32]).unwrap();
    let mut b = Session::new(1, &[1; 16], 1, 100, vec![2; 32]).unwrap();
    b.start().unwrap();
    a.write_handshake(&mut h).unwrap();
    assert!(b.receive(&a.pop().unwrap()).is_err());
    assert!(b.pop().is_none());
}

#[test]
fn hybrid_chain_boundaries_and_tampering() {
    let max = MAX - 66 - pq::CT - pq::EK;
    for offset in [50, 50 + pq::CT, 49 + pq::CT + pq::EK, MAX - 1] {
        let (mut a, mut b) = ready(false);
        let mut msg = vec![b'a'; max];
        msg[0] = 3;
        let mut frame = a.seal(msg).unwrap();
        assert_eq!(frame.len(), MAX);
        frame[offset] ^= 1;
        assert!(b.receive(&frame).is_err());
        frame[offset] ^= 1;
        assert!(b.receive(&frame).is_err());
    }
    let (mut a, mut b) = ready(false);
    for expected in [MAX, MAX - pq::CT - pq::EK] {
        let msg = vec![3; max];
        let frame = a.seal(msg.clone()).unwrap();
        assert_eq!(frame.len(), expected);
        assert_eq!(b.receive(&frame).unwrap(), msg);
    }
    let (mut a, _) = ready(false);
    assert!(a.seal(vec![3; max + 1]).is_err());
}

#[test]
fn reconnect_rekeys() {
    let (mut a, _) = ready(true);
    let rs = a.resume().unwrap();
    let (mut next, _) = pair(rs.clone(), 2);
    assert_ne!(a.c, next.c);
    assert_ne!(a.code(), next.code());
    assert_ne!(rs, next.resume().unwrap());
}

#[test]
fn join_and_resume_vectors() {
    let c = std::array::from_fn(|i| i as u8);
    let s = std::array::from_fn(|i| (i + 32) as u8);
    let proof = derive::<32>(&[0; 32], &c, b"room-v2/join");
    assert_eq!(
        hex::encode(*proof),
        "1fb3433d8d11be00480727b121f50a81c0c74be5458becd8e9d5f7601086042f"
    );
    assert_eq!(
        hex::encode(Sha256::digest(*proof)),
        "337c1570b98d306a29b7ef2f838b2af60d2f9b67abd9b1499e7a26308b2a4e6e"
    );
    assert_eq!(
        hex::encode(*derive::<32>(&c, &s, b"room-v2/resume")),
        "34664ce5b264220de887757c8b5fb0c41cd20d26dc975050cf7afc8ebe8ba899"
    );
}
