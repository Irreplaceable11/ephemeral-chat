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

test("reject overflows before sealing, including JSON escapes", () => {
  assert.equal(textRecord("a".repeat(8193)), undefined);
  assert.equal(textRecord("\u0001".repeat(8192)), undefined);
  assert.equal(textRecord("\u0001".repeat(8174)).length, 49152 - 66);
  assert.equal(textRecord("\u0001".repeat(8174) + "a"), undefined);
});
