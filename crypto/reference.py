"""Test only. Emit one reproducible exchange for test-wasm.mjs.
Requires noiseprotocol==0.3.1, kyber-py==1.2.0 and cryptography==51.0.1.
"""
import base64
import hashlib
import hmac
import json
import struct

from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from noise.connection import Keypair, NoiseConnection
from kyber_py.ml_kem import ML_KEM_768


def public(i):
    return ML_KEM_768.key_derive(fixed(i) + fixed(i + 1))[0]


def fixed(n):
    return bytes([n]) * 32


def b64(buf):
    return base64.urlsafe_b64encode(buf).decode().rstrip("=")


def hkdf(salt, key, label, size=32):
    return HKDF(SHA256(), size, salt, b"room-v2/" + label).derive(key)


def digest(*buffers):
    return hashlib.sha256(b"".join(buffers)).digest()


def outer(kind):
    return struct.pack(">BBQ", 2, kind, 1)


room = bytes(16)
p = b"room-v2/X25519+ML-KEM-768/1" + room + struct.pack(">QQ", 1, 100)
a, b = [NoiseConnection.from_name(b"Noise_NNpsk0_25519_ChaChaPoly_SHA256") for _ in range(2)]
a.set_as_initiator()
b.set_as_responder()
for i, peer in enumerate((a, b), 1):
    peer.set_prologue(p)
    peer.set_psks(psk=fixed(0))
    peer.set_keypair_from_private_bytes(Keypair.EPHEMERAL, fixed(i))
    peer.start_handshake()

frames = []
for tx, rx in ((a, b), (b, a)):
    handshake = tx.write_message()
    assert not rx.read_message(handshake)
    frames.append(outer(1) + handshake)

h = a.get_handshake_hash()
assert h == b.get_handshake_hash()
b0, a0, b1, a1 = [X25519PrivateKey.from_private_bytes(fixed(i)) for i in (3, 10, 14, 18)]
s = fixed(9)
pk = b0.public_key().public_bytes_raw()
offer = pk + public(4) + public(6)
kem, ct = ML_KEM_768._encaps_internal(public(4), fixed(8))
frames += [outer(2) + b.encrypt(b"\x21" + offer), outer(2) + a.encrypt(b"\x22" + s + ct)]
c = digest(p, h, offer, ct)
s = hkdf(c, s + kem, b"hybrid-768")
rs = hkdf(c, s, b"resume")
code = digest(b"room-v2/check", c, s)[:16].hex(" ", 2).upper()
root = hkdf(c, s, b"root")
roots = []

# Each key pair in the dialogue determines one chain.
for local, remote, role, kind, pn, peer, own in (
    (a0, b0, "A", 1, 0, 6, 11), (b1, a0, "B", 1, 0, 11, 15), (a1, b1, "A", 2, 1, 15, 19)
):
    kem, ct = ML_KEM_768._encaps_internal(public(peer), fixed(own + 2))
    mixed = hkdf(root, local.exchange(remote.public_key()) + kem, b"hybrid-768")
    material = hkdf(root, mixed, b"rk", 64)
    root, ck = material[:32], material[32:]
    roots.append(root.hex())
    mk = hmac.digest(ck, b"\x01", "sha256")
    record = hkdf(c, mk, b"record", 44)
    header = outer(3) + local.public_key().public_bytes_raw() + struct.pack(">II", pn, 0)
    header += ct + public(own)
    aad = c + bytes([int(role == "B")]) + header
    control = dict(role=role, roomId=b64(room), epoch=1, C=b64(c))
    msg = bytes([kind]) + json.dumps(control, separators=(",", ":")).encode()
    frames.append(header + AESGCM(record[:32]).encrypt(record[32:], msg, aad))

print(json.dumps(dict(P=p.hex(), H=h.hex(), C=c.hex(), code=code, rs=rs.hex(),
                      roots=roots, frames=[f.hex() for f in frames]), indent=2))
