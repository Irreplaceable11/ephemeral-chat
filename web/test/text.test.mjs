import test from "node:test";
import assert from "node:assert/strict";
import {
  fields,
  read,
  record,
  textRecord,
  encode,
  random,
} from "../src/worker/wire.ts";

test("text padding preserves the original strict JSON schema", () => {
  const id = encode(random(16));
  for (const text of [
    "你好 👋",
    "a".repeat(214),
    "a".repeat(215),
    "a".repeat(8192),
  ]) {
    const data = textRecord(text, id);
    assert.equal(data[0], 3);
    assert.equal(
      data.length,
      Math.ceil(record(3, { id, text }).length / 256) * 256,
    );
    const obj = read(data);
    fields(obj, "id text");
    assert.deepEqual(obj, { id, text });
  }
});

test("negotiated order is carried inside the padded text record only", () => {
  const id = encode(random(16));
  const text = "A reply";
  const data = textRecord(text, id, 42);
  assert.equal(data.length % 256, 0);
  assert.deepEqual(read(data), { id, text, order: 42 });
  assert.throws(() => fields(read(data), "id text"));
  assert.equal(textRecord("\u0001".repeat(7795) + "aa", id, 42), undefined);
});

test("reject overflows before sealing, including JSON escapes", () => {
  assert.equal(textRecord("a".repeat(8193)), undefined);
  assert.equal(textRecord("\u0001".repeat(8192)), undefined);
  const boundary = "\u0001".repeat(7795) + "aa";
  assert.equal(textRecord(boundary).length, 49152 - 66 - 1088 - 1184);
  assert.equal(textRecord(boundary + "a"), undefined);
});
