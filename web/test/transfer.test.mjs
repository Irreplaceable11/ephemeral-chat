import { test } from "node:test";
import assert from "node:assert/strict";
import { Transfer, validOffer } from "../src/worker/transfer.ts";
import { defaultLimits, parseLimits } from "../src/limits.ts";
import {
  proof,
  verifier,
  decode,
  encode,
  parse,
  read,
  record,
} from "../src/worker/wire.ts";

test("join proof, canonical base64url and flat JSON", () => {
  const secret = Uint8Array.from({ length: 32 }, (_, i) => i);
  assert.equal(
    Buffer.from(proof(secret)).toString("hex"),
    "1fb3433d8d11be00480727b121f50a81c0c74be5458becd8e9d5f7601086042f",
  );
  assert.equal(verifier(secret), "M3wVcLmNMGopt-8vg4sq9g0vm2er2bFJnnomMIsqTm4");
  assert.throws(() => decode(encode(secret) + "="));
  assert.throws(() => decode("A".repeat(42) + "B"));
  for (const json of [
    '{"type":1,"type":2}',
    '{"\\u0061":1,"a":2}',
    '{"a":{}}',
    '{"a":-1}',
  ])
    assert.throws(() => parse(json));
  assert.deepEqual(read(record(3, { text: '你好 "x": "b"' })), {
    text: '你好 "x": "b"',
  });
});
const base = {
  id: encode(new Uint8Array(16)),
  name: "a.txt",
  kind: "file",
  mime: "text/plain",
};
test("T05 / T07 byte limits and unsafe names", () => {
  for (const [size, chunks] of [
    [32768, 1],
    [32769, 2],
    [25 * 1048576, 800],
  ])
    validOffer({ ...base, size, chunks });
  for (const [size, chunks] of [
    [0, 0],
    [32769, 1],
    [25 * 1048576 + 1, 801],
  ])
    assert.throws(() => validOffer({ ...base, size, chunks }));
  for (const name of ["..", "a/b", "x\\f", "a\u202eb", "测".repeat(61)])
    assert.throws(() => validOffer({ ...base, name, size: 1, chunks: 1 }));
});
test("overload pauses new offers and preserves accepted transfers", async () => {
  const a = endpoint(),
    b = endpoint();
  const file = new File(["hello"], "a.txt");
  a.transfer.offer(file, "file");
  a.sendTo(b);
  b.transfer.decide(b.events[0].offer.id, true);
  b.sendTo(a);
  a.transfer.limits = b.transfer.limits = { ...defaultLimits, paused: true };
  for (let i = 0; i < 50 && a.events.at(-1).type !== "ATTACHMENT"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    a.sendTo(b);
    b.sendTo(a);
  }
  assert.equal(a.events.at(-1).type, "ATTACHMENT");
  a.transfer.offer(file, "file");
  assert.equal(a.events.at(-1).type, "ERROR");
  assert.equal(a.output.length, 0);
  a.transfer.limits = defaultLimits;
  a.transfer.offer(file, "file");
  a.sendTo(b);
  assert.equal(b.output.at(-1)[0], 12);
});
function endpoint() {
  const output = [],
    events = [];
  const transfer = new Transfer(
    (d) => output.push(d.slice()),
    (e) => events.push(e),
    () => true,
  );
  return {
    transfer,
    events,
    output,
    sendTo(target) {
      while (output.length) target.transfer.receive(output.shift());
    },
  };
}
test("negotiated direct window batches ACKs and pipelines only FIN", async () => {
  const a = endpoint(),
    b = endpoint();
  for (const p of [a, b]) {
    p.transfer.direct = p.transfer.batchAcks = true;
    p.transfer.blockSize = 16327;
  }
  const bytes = new Uint8Array(16327 * 14 + 11).fill(123);
  a.transfer.offer(new File([bytes], "direct.bin"), "file");
  a.sendTo(b);
  const id = b.events[0].offer.id;
  b.transfer.decide(id, true);
  b.sendTo(a);
  for (let i = 0; i < 100 && a.output.at(-1)?.[0] !== 15; i++)
    await new Promise((r) => setTimeout(r, 5));
  assert.equal(a.output.filter((r) => r[0] === 13).length, 15);
  assert.equal(a.output.at(-1)[0], 15);
  // Even a valid authenticated DONE cannot precede the final block ACK.
  assert.throws(() => a.transfer.receive(record(16, { id })));
  assert.throws(() => a.transfer.receive(record(14, { id, next: 5 })));
  a.sendTo(b);
  assert.deepEqual(
    b.output.filter((r) => r[0] === 14).map((r) => read(r).next),
    [1, 5, 9, 13, 15],
  );
  assert.deepEqual(
    new Uint8Array(await b.events.at(-1).blob.arrayBuffer()),
    bytes,
  );
  b.sendTo(a);
  assert.equal(a.events.at(-1).type, "ATTACHMENT");
  assert.equal(a.output.length, 0);
});
test("WAN window tolerates delayed ACKs, recovers and stays bounded", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const a = endpoint();
  a.transfer.direct = a.transfer.batchAcks = true;
  a.transfer.blockSize = 16327;
  a.transfer.offer(new File([new Uint8Array(16327 * 250)], "wan.bin"), "file");
  const id = read(a.output[0]).id;
  a.transfer.receive(record(11, { id }));
  async function ack(next, time) {
    for (let i = 0; i < 100 && a.transfer.job.next < next; i++)
      await new Promise((r) => setTimeout(r, 2));
    now = time;
    a.transfer.receive(record(14, { id, next }));
    return a.transfer.job.window;
  }
  assert.equal(await ack(1, 90), 16);
  assert.equal(await ack(2, 310), 16);
  assert.equal(await ack(3, 500), 12);
  for (let n = 7; n <= 15; n += 4) await ack(n, 590);
  assert.ok((await ack(19, 600)) > 16);
  for (let n = 23; n <= 147; n += 4) {
    const window = await ack(n, now + 15);
    assert.ok(window <= 60 && window * 16327 <= 1048576);
  }
  for (let n = 148; n <= 171; n++) await ack(n, now + 500);
  assert.equal(a.transfer.job.window, 6);
  a.transfer.clear();
});
test("direct acknowledgement deadline flushes short batches and stops on cancel", (t) => {
  let now = 200;
  t.mock.method(performance, "now", () => now);
  const b = endpoint();
  b.transfer.direct = b.transfer.batchAcks = true;
  b.transfer.receive(record(10, { ...base, size: 32768 * 7, chunks: 7 }));
  b.transfer.decide(base.id, true);
  const push = (n) => {
    const chunk = new Uint8Array(32768 + 21);
    chunk[0] = 13;
    new DataView(chunk.buffer).setUint32(17, n);
    b.transfer.receive(chunk);
  };
  push(0);
  push(1);
  assert.equal(read(b.output.at(-1)).next, 1);
  now += 101;
  b.transfer.tick();
  assert.equal(read(b.output.at(-1)).next, 2);
  push(2);
  b.transfer.cancel(base.id);
  now += 101;
  b.transfer.tick();
  assert.equal(b.output.at(-1)[0], 12);
});
test("direct read ahead pauses on backpressure and cancellation wipes cached bytes", async () => {
  let writable = true;
  const sent = [];
  const a = new Transfer(
    (data) => {
      sent.push(data.slice());
      if (data[0] === 13) writable = false;
    },
    () => {},
    () => writable,
  );
  a.direct = a.batchAcks = true;
  a.offer(new File([new Uint8Array(32768 * 20).fill(8)], "a.bin"), "file");
  const id = read(sent[0]).id;
  a.receive(record(11, { id }));
  for (let i = 0; i < 100 && !a.job?.slice; i++)
    await new Promise((r) => setTimeout(r, 5));
  const slice = a.job.slice;
  assert.equal(slice.byteLength, 8 * 32768);
  assert.equal(sent.length, 2);
  assert.equal(slice[0], 0);
  assert.equal(slice.at(-1), 8);
  writable = true;
  a.tick();
  assert.equal(sent.length, 3);
  a.cancel(id);
  assert.ok(slice.every((b) => b === 0));
});
test("T06 / T15 cancellation drains in-flight chunks and rejects invalid FIN", () => {
  for (const cancel of [true, false]) {
    const b = endpoint();
    b.transfer.receive(record(10, { ...base, size: 1, chunks: 1 }));
    b.transfer.decide(base.id, true);
    if (cancel) b.transfer.cancel(base.id);
    const chunk = new Uint8Array(22);
    chunk[0] = 13;
    b.transfer.receive(chunk);
    if (!cancel)
      assert.throws(() =>
        b.transfer.receive(
          record(15, { id: base.id, size: 1, sha256: "wrong" }),
        ),
      );
    assert.ok(!b.events.some((e) => e.type === "ATTACHMENT"));
  }
});
test("T06 clearing at 90% or before FIN wipes retained chunks", () => {
  for (const received of [9, 10]) {
    const b = endpoint();
    const size = 10 * 32768;
    b.transfer.receive(record(10, { ...base, size, chunks: 10 }));
    b.transfer.decide(base.id, true);
    const chunk = new Uint8Array(21 + 32768);
    chunk[0] = 13;
    chunk.fill(73, 21);
    for (let i = 0; i < received; i++) {
      new DataView(chunk.buffer).setUint32(17, i);
      b.transfer.receive(chunk);
    }
    // Retain our own references so dropping the job alone cannot pass.
    const parts = b.transfer.job.parts.slice();
    assert.equal(parts.length, received);
    assert.ok(parts.every((part) => part.every((v) => v === 73)));
    b.output.length = 0;
    b.transfer.clear();
    b.transfer.tick();
    assert.ok(parts.every((part) => part.every((v) => v === 0)));
    assert.equal(b.transfer.busy, false);
    assert.equal(b.output.length, 0);
    assert.equal(b.events.at(-1).type, "CANCELLED");
    assert.ok(!b.events.some((e) => e.type === "ATTACHMENT"));
  }
});
test("T15 simultaneous offers resolve to one transfer", () => {
  const a = endpoint(),
    b = endpoint();
  for (const p of [a, b])
    p.transfer.offer(new File(["sample"], "test.txt"), "file");
  a.sendTo(b);
  b.sendTo(a);
  a.sendTo(b);
  const live = (p) =>
    p.events.filter(
      (e) =>
        e.type === "OFFER" &&
        !p.events.some(
          (other) => other.type === "CANCELLED" && other.id === e.offer.id,
        ),
    );
  assert.equal(live(a).length, 1);
  assert.equal(live(b).length, 1);
  assert.equal(live(a)[0].offer.id, live(b)[0].offer.id);
  assert.notEqual(live(a)[0].mine, live(b)[0].mine);
});
test("deployment policy rejects unsupported values and oversized transfers in both directions", () => {
  for (const bad of [
    { imageMiB: 11 },
    { fileMiB: 26 },
    { bulkKbps: 0 },
    { targetKiB: 2049 },
  ])
    assert.throws(() => parseLimits({ ...defaultLimits, ...bad }));
  const a = endpoint();
  a.transfer.limits = parseLimits({
    ...defaultLimits,
    fileMiB: 1,
    imageMiB: 1,
  });
  const size = 1048577;
  a.transfer.offer(new File([new Uint8Array(size)], "test.bin"), "file");
  assert.equal(a.events.at(-1).type, "ERROR");
  assert.equal(a.output.length, 0);
  a.transfer.receive(
    record(10, { ...base, kind: "image", mime: "image/png", size, chunks: 33 }),
  );
  assert.equal(a.output[0][0], 12);
  assert.ok(!a.events.some((e) => e.type === "OFFER"));
  a.transfer.offer(new File(["ok"], "test.txt"), "file");
  assert.equal(a.events.at(-1).type, "OFFER");
});
for (const [bulkKbps, windowBlocks] of [
  [3500, 2],
  [20000, 8],
])
  test(`T05 ${windowBlocks}-block window, digest and round trip`, async () => {
    const a = endpoint(),
      b = endpoint();
    a.transfer.limits = { ...defaultLimits, bulkKbps };
    const data = new Uint8Array(32768 * 9 + 1).fill(73);
    a.transfer.offer(new File([data], "test.txt"), "file");
    a.sendTo(b);
    b.transfer.decide(b.events[0].offer.id, true);
    b.sendTo(a);
    for (let i = 0; i < 100 && a.output.length < windowBlocks; i++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(a.output.length, windowBlocks);
    for (
      let i = 0;
      i < 100 && !a.events.some((e) => e.type === "ATTACHMENT");
      i++
    ) {
      a.sendTo(b);
      b.sendTo(a);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.deepEqual(
      new Uint8Array(await b.events.at(-1).blob.arrayBuffer()),
      data,
    );
    assert.equal(a.events.at(-1).type, "ATTACHMENT");
  });
