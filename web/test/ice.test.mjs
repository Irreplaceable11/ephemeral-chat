import test from "node:test";
import assert from "node:assert/strict";
import { stunUrls } from "../src/limits.ts";
import { Peer, failureStage } from "../src/session/peer.ts";

test("a slow full queue shrinks, resumes and recovers after two fast drains", (t) => {
  let now = 0, sent = 0;
  t.mock.method(performance, "now", () => now);
  const peer = new Peer({ post: () => sent++ });
  const dc = {
    readyState: "open",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 65536,
    send(frame) { this.bufferedAmount += frame.byteLength; },
  };
  peer.dc = dc;
  for (let i = 0; i < 27; i++) peer.frame("", new ArrayBuffer(16384));
  assert.equal(sent, 16);
  now = 1250;
  peer.drained(dc);
  assert.equal(dc.bufferedAmountLowThreshold, 65536);
  dc.bufferedAmount = 0;
  peer.drained({ ...dc });
  assert.equal(sent, 16);
  peer.drained(dc);
  assert.equal(sent, 19);
  assert.equal(dc.bufferedAmountLowThreshold, 16384);
  for (const [elapsed, expected] of [[90, 22], [120, 25], [90, 27]]) {
    now += elapsed;
    dc.bufferedAmount = 0;
    peer.drained(dc);
    assert.equal(sent, expected);
    assert.equal(dc.bufferedAmountLowThreshold, 16384);
  }
  peer.frame("", new ArrayBuffer(16384));
  now += 80;
  dc.bufferedAmount = 0;
  peer.drained(dc);
  assert.equal(dc.bufferedAmountLowThreshold, 65536);
  assert.equal(peer.pending.length, 0);
});

test("sustained backlog below the high mark shrinks without losing the next wakeup", (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const peer = new Peer({ post() {} });
  const dc = peer.dc = {
    readyState: "open",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 65536,
    send(frame) { this.bufferedAmount += frame.byteLength; },
  };
  const frame = () => peer.frame("", new ArrayBuffer(16384));
  for (let n = 0; n < 6; n++) frame();
  now = 900;
  dc.bufferedAmount = 65536;
  peer.drained(dc);
  frame();
  now = 1800;
  frame();
  assert.equal(dc.bufferedAmountLowThreshold, 65536);
  now = 1900;
  frame();
  assert.equal(dc.bufferedAmountLowThreshold, 16384);
  assert.equal(peer.pending.length, 1);
  dc.bufferedAmount = 16384;
  peer.drained(dc);
  assert.equal(peer.pending.length, 0);
  assert.equal(dc.bufferedAmount, 32768);
});

test("continuous fast refills above the low mark do not imply a slow path", (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const peer = new Peer({ post() {} });
  const dc = peer.dc = {
    readyState: "open",
    bufferedAmount: 65536,
    bufferedAmountLowThreshold: 65536,
    send(frame) { this.bufferedAmount += frame.byteLength; },
  };
  for (; now <= 2500; now += 25) {
    dc.bufferedAmount = 81920;
    peer.frame("", new ArrayBuffer(16384));
    assert.equal(dc.bufferedAmountLowThreshold, 65536);
  }
  assert.equal(peer.pending.length, 0);
});

test("STUN stays opt-in, preserves legacy endpoints, deduplicates and bounds", () => {
  assert.deepEqual(stunUrls("", undefined), []);
  assert.deepEqual(stunUrls("stun:a.example:3478", undefined), [
    "stun:a.example:3478",
  ]);
  assert.deepEqual(
    stunUrls("stun:a", "stun:A,stun:[2001:db8::1]:3478,stun:b"),
    ["stun:a", "stun:[2001:db8::1]:3478", "stun:b"],
  );
  assert.deepEqual(stunUrls("turn:x", "stun:user@x,stun:x:0,stun:[:::]"), []);
  assert.deepEqual(stunUrls("stun:a", "stun:b,stun:c,stun:d,stun:e").length, 4);
});
test("classify the last completed setup phase without assuming NAT type", () => {
  const d = { stun: true, described: false, iceReady: false, mapped: false };
  assert.equal(failureStage(d), "directSignal");
  d.described = true;
  assert.equal(failureStage(d), "directStun");
  d.mapped = true;
  assert.equal(failureStage(d), "directIce");
  d.iceReady = true;
  assert.equal(failureStage(d), "directChannel");
});
test("second address family survives one rejected candidate and one STUN error", async (t) => {
  const orig = globalThis.RTCPeerConnection;
  t.after(() => {
    globalThis.RTCPeerConnection = orig;
  });
  const calls = [],
    signals = [],
    states = [];
  let rtc;
  const sdp =
    "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 " +
    "CD:".repeat(31) +
    "AB\r\n";
  globalThis.RTCPeerConnection = class {
    constructor(config) {
      this.config = config;
      rtc = this;
    }
    createDataChannel() {
      return (this.dc = { close() {}, readyState: "connecting" });
    }
    async setLocalDescription() {
      this.localDescription = { type: "offer", sdp };
    }
    async setRemoteDescription(d) {
      this.remoteDescription = d;
    }
    async addIceCandidate(ice) {
      calls.push(ice?.candidate ?? "end");
      if (calls.length === 1)
        throw new DOMException("unavailable", "OperationError");
    }
    close() {
      this.closed = true;
    }
  };
  const peer = new Peer({
    post: (c) => signals.push(c.signal),
    update: (s) => states.push(s),
    available: () => true,
    failed: () => assert.fail("premature fallback"),
  });
  t.after(() => peer.disable());
  const urls = ["stun:unavailable.example", "stun:[2001:db8::1]:3478"];
  peer.enable({ stun: urls, timeout: 8000 }, true);
  peer.request();
  assert.equal(rtc, undefined);
  const id = signals[0].id;
  const recv = (p2p, value = "") => peer.signal({ id, p2p, value });
  recv("accept");
  assert.deepEqual(
    rtc.config.iceServers.map((s) => s.urls),
    urls,
  );
  rtc.onicecandidateerror({ errorCode: 701 });
  const a = "candidate:1 1 UDP 1 192.0.2.2 5555 typ host";
  const b = "candidate:2 1 UDP 1 2001:db8::2 5555 typ host";
  recv("ice", a);
  recv("ice", b);
  recv("ice", b);
  recv("ice-end");
  recv("answer", sdp);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [a, b, "end"]);
  rtc.onicecandidate({ candidate: { candidate: b, type: "host" } });
  rtc.onicecandidate({ candidate: null });
  assert.equal(signals.at(-1).p2p, "ice-end");
  rtc.sctp = { maxMessageSize: 65536 };
  rtc.dc.readyState = "open";
  rtc.dc.onopen();
  recv("ready", "32768");
  assert.equal(states.at(-1), "direct");
  peer.close();
  assert.ok(rtc.closed);
});
