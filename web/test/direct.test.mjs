import test from "node:test";
import assert from "node:assert/strict";
import { Cipher, Direct } from "../src/worker/direct.ts";
import { Peer, validateSDP } from "../src/session/peer.ts";
import { encode, random, record } from "../src/worker/wire.ts";
import { validOffer } from "../src/worker/transfer.ts";

const id = encode(random(16)),
  seed = random(32);
const message = record(11, { id });
test("an incoming approval must be committed by the Worker before ICE", () => {
  let count = 0;
  const original = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class {
    constructor() {
      count++;
      throw Error();
    }
  };
  try {
    const out = [];
    const peer = new Peer({
      available: () => true,
      post: (c) => out.push(c.signal),
      update: () => {},
      failed: () => {},
    });
    peer.enable({ timeout: 3000, stun: [] }, false);
    const signal = (p2p) => peer.signal({ id, p2p, value: "" });
    signal("request");
    signal("granted");
    peer.accept();
    peer.accept();
    assert.equal(out.length, 1);
    assert.equal(count, 0);
    signal("stop");
    signal("granted");
    assert.equal(count, 0);
    peer.disable();
  } finally {
    globalThis.RTCPeerConnection = original;
  }
});
test("chain steps erase prior material and closing suppresses pending plaintext", async () => {
  const root = seed.slice();
  const frames = [];
  const channel = new Direct(
    id,
    root,
    "A",
    { fileMiB: 100, imageMiB: 15 },
    (event) => frames.push(event),
    () => assert.fail(),
  );
  assert.ok(root.every((v) => v === 0));
  const before = channel.tx.seed.slice();
  await channel.tx.process(message, true);
  assert.notDeepEqual(channel.tx.seed, before);
  assert.notDeepEqual(channel.tx.seed, channel.rx.seed);
  channel.transfer.offer(new File([message], "abc.bin"), "file");
  const buffers = [...channel.plaintext];
  assert.equal(buffers.length, 1);
  channel.close();
  await channel.sending;
  assert.ok(buffers[0].every((v) => v === 0));
  assert.ok(
    channel.tx.seed.every((v) => v === 0) &&
      channel.rx.seed.every((v) => v === 0),
  );
  assert.ok(!frames.some((e) => e.type === "FRAME"));
});
test("crossed requests elect A, late answers cannot reopen after timeout", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const messages = [];
  let state = "";
  const guest = new Peer({
    available: () => true,
    post: (cmd) => messages.push(cmd.signal),
    update: (s) => (state = s),
    failed: () => {},
  });
  guest.enable({ timeout: 3000, stun: [] }, false);
  guest.request();
  const old = messages[0];
  t.mock.timers.tick(30000);
  assert.equal(state, "relay");
  guest.signal({ ...old, p2p: "accept" });
  assert.equal(state, "relay");
  guest.request();
  guest.signal({ p2p: "request", id, value: "" });
  assert.equal(messages[3].id, id);
  assert.equal(messages[3].p2p, "accept");
  assert.equal(state, "incoming");
  guest.signal({ p2p: "granted", id, value: "" });
  // Node has no PeerConnection. The connection attempt must return to relay.
  assert.equal(state, "relay");
});
test("direct AEAD binds direction, negotiation, file, counter and contents", async () => {
  const tx = new Cipher(seed, id, "A");
  const rx = () => new Cipher(seed, id, "A");
  const first = await tx.process(message, true);
  const second = await tx.process(message, true);
  const reader = rx();
  assert.deepEqual(await reader.process(first, false), message);
  assert.deepEqual(await reader.process(second, false), message);
  for (const i of [0, 19, 20, first.length - 1]) {
    const bad = first.slice();
    bad[i] ^= 1;
    await assert.rejects(rx().process(bad, false));
  }
  await assert.rejects(rx().process(first.slice(0, -1), false));
  await assert.rejects(rx().process(second, false));
  await assert.rejects(reader.process(first, false));
  for (const wrong of [
    new Cipher(seed, id, "B"),
    new Cipher(seed, encode(random(16)), "A"),
    new Cipher(random(32), id, "A"),
  ])
    await assert.rejects(wrong.process(first, false));
  tx.close();
  await assert.rejects(tx.process(message, true));
});
test("only application SDP with one SHA-256 fingerprint", () => {
  const media = "m=application 9 UDP/DTLS/SCTP webrtc-datachannel";
  const fp = "a=fingerprint:sha-256 " + "AB:".repeat(31) + "CD";
  validateSDP(media + "\r\n" + fp + "\r\n");
  for (const bad of [
    media,
    fp,
    media + "\n" + fp + "\n" + fp,
    media + "\n" + fp + "\nm=audio 9",
    media + "\n" + fp.slice(1),
  ])
    assert.throws(() => validateSDP(bad));
});
test("consent, stale answer, cancellation, simultaneous requests and cooldown", () => {
  let created = 0;
  const old = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class {
    constructor() {
      created++;
      throw Error();
    }
  };
  try {
    const out = [];
    let state;
    const peer = new Peer({
      post: (c) => out.push(c.signal),
      available: () => true,
      update: (s) => (state = s),
      failed: () => {},
    });
    peer.enable({ timeout: 10000, stun: [] }, true);
    const request = { p2p: "request", id, value: "" };
    peer.signal(request);
    peer.signal(request);
    assert.equal(state, "incoming");
    peer.close();
    peer.signal(request);
    assert.equal(state, "relay");
    peer.request();
    peer.request();
    const own = out.at(-1);
    peer.signal(request);
    peer.signal({ ...request, p2p: "accept" });
    assert.equal(state, "requesting");
    assert.equal(created, 0);
    peer.close();
    peer.signal({ ...own, p2p: "accept" });
    assert.equal(created, 0);
    peer.request();
    peer.signal({ ...out.at(-1), p2p: "accept" });
    assert.equal(created, 1);
    assert.equal(state, "relay");
    peer.disable();
    peer.request();
    assert.equal(state, "relay");
  } finally {
    globalThis.RTCPeerConnection = old;
  }
});
test("independent direct size ceiling", () => {
  const o = {
    id,
    size: 100 * 1048576,
    chunks: 3200,
    kind: "file",
    name: "a",
    mime: "",
  };
  validOffer(o, true);
  assert.throws(() => validOffer(o));
  assert.throws(() =>
    validOffer({ ...o, size: o.size + 1, chunks: 3201 }, true),
  );
  assert.throws(() =>
    validOffer({ ...o, kind: "image", mime: "image/png" }, true),
  );
});
test(
  "direct round trip crosses segment boundary and requires consent",
  { timeout: 5000 },
  async () => {
    let a, b;
    const file = new File([random(127), new Uint8Array(1048576)], "sample.bin");
    const events = [];
    const make = (role, other) =>
      new Direct(
        id,
        seed.slice(),
        role,
        { fileMiB: 100, imageMiB: 15 },
        (e) => {
          const me = role === "A" ? a : b;
          if (e.type === "FRAME") {
            other().receive(e.data);
            queueMicrotask(() => me.drain());
          } else events.push(e);
        },
        () => assert.fail("direct protocol failure"),
      );
    a = make("A", () => b);
    b = make("B", () => a);
    for (const endpoint of [a, b]) {
      endpoint.negotiate(true, "32768");
      endpoint.negotiate(false, "16384");
      assert.equal(endpoint.transfer.blockSize, 16384);
    }
    a.transfer.offer(file, "file");
    const wait = async (predicate) => {
      while (!predicate()) await new Promise((r) => setTimeout(r, 5));
    };
    await wait(() => events.some((e) => e.type === "OFFER" && !e.mine));
    assert.ok(!events.some((e) => e.type === "PROGRESS"));
    b.transfer.decide(events[0].offer.id, true);
    await wait(() => events.some((e) => e.type === "ATTACHMENT" && e.mine));
    const got = events.find((e) => e.blob);
    assert.deepEqual(await got.blob.arrayBuffer(), await file.arrayBuffer());
    a.close();
    b.close();
  },
);
