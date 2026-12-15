import { test } from "node:test";
import assert from "node:assert/strict";
import { Transfer, validOffer } from "../src/worker/transfer.ts";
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
test("T05 eight-block window, digest and round trip", async () => {
  const a = endpoint(),
    b = endpoint();
  const data = new Uint8Array(32768 * 9 + 1).fill(73);
  a.transfer.offer(new File([data], "test.txt"), "file");
  a.sendTo(b);
  b.transfer.decide(b.events[0].offer.id, true);
  b.sendTo(a);
  for (let i = 0; i < 100 && a.output.length < 8; i++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(a.output.length, 8);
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
