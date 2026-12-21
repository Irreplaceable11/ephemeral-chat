import test from "node:test";
import assert from "node:assert/strict";
import { Stripe } from "../src/session/stripe.ts";

function frame(seq) {
  const data = new ArrayBuffer(16384);
  new DataView(data).setUint32(16, seq);
  return data;
}
const seq = (data) => new DataView(data).getUint32(16);

test("global delivery order and bounded receipt window across independent lanes", (t) => {
  const tx = new Stripe(assert.fail, assert.fail);
  const rx = new Stripe(assert.fail, (ack) => tx.acknowledge(ack));
  t.after(() => {
    tx.close();
    rx.close();
  });
  tx.activate();
  rx.activate();
  const out = [];
  const deliver = (data) => out.push(seq(data));
  for (let n = 0; n < 60; n++) tx.track(n % 2, frame(n));
  assert.ok(tx.blocked);
  assert.throws(() => tx.track(0, frame(60)));
  assert.throws(() => rx.receive(1, frame(60), deliver));
  for (let n = 1; n < 60; n += 2) rx.receive(1, frame(n), deliver);
  assert.deepEqual(out, []);
  assert.throws(() => rx.receive(1, frame(1), deliver));
  for (let n = 0; n < 60; n += 2) rx.receive(0, frame(n), deliver);
  assert.deepEqual(
    out,
    Array.from({ length: 60 }, (_, i) => i),
  );
  assert.ok(!tx.blocked);
  assert.throws(() => rx.receive(0, frame(58), deliver));
  assert.throws(() => rx.receive(0, new ArrayBuffer(20), deliver));
  const ack = new ArrayBuffer(4);
  new DataView(ack).setUint32(0, 60);
  assert.throws(() => tx.acknowledge(ack));
});

for (const lost of [0, 1])
  test("replay only missing ciphertext on loss of path " + lost, (t) => {
    const tx = new Stripe(assert.fail, assert.fail);
    const rx = new Stripe(assert.fail, (ack) => tx.acknowledge(ack));
    t.after(() => {
      tx.close();
      rx.close();
    });
    const out = [];
    const deliver = (data) => out.push(seq(data));
    const frames = Array.from({ length: 18 }, (_, i) => frame(i));
    for (const [n, data] of frames.entries()) {
      tx.track(n % 2, data);
      if (n < 9 || n % 2 !== lost) rx.receive(n % 2, data.slice(0), deliver);
    }
    const last = rx.drop(lost);
    tx.drop(lost);
    assert.ok(tx.blocked);
    assert.throws(() => tx.recover(1 - lost, last));
    assert.throws(() => tx.recover(lost, 18));
    tx.recover(lost, last);
    assert.throws(() => tx.recover(lost, last));
    assert.ok(!tx.blocked);
    for (const data of tx.replay) {
      assert.equal(data, frames[seq(data)]);
      assert.equal(seq(data) % 2, lost);
      assert.ok(seq(data) > last);
      rx.receive(1 - lost, data.slice(0), deliver);
    }
    assert.deepEqual(out, frames.map(seq));
    assert.throws(() => rx.receive(lost, frame(18), deliver));
  });

test("gap and tail watchdogs, delayed receipts and teardown", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lost = [],
    acks = [];
  const link = () =>
    new Stripe(
      (i) => lost.push(i),
      (a) => acks.push(new DataView(a).getUint32(0)),
    );
  const rx = link(),
    tx = link();
  rx.receive(0, frame(0), () => {});
  rx.receive(0, frame(2), () => {});
  tx.activate();
  tx.track(0, frame(0));
  t.mock.timers.tick(200);
  assert.deepEqual(acks, [0]);
  t.mock.timers.tick(2800);
  assert.deepEqual(lost, [1]);
  t.mock.timers.tick(1500);
  assert.deepEqual(lost, [1, 0]);
  const cancelled = link();
  cancelled.activate();
  cancelled.track(1, frame(0));
  cancelled.receive(0, frame(0), () => {});
  cancelled.receive(0, frame(2), () => {});
  cancelled.close();
  t.mock.timers.tick(10000);
  assert.deepEqual(lost, [1, 0]);
  assert.deepEqual(acks, [0]);
});
