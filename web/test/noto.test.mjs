import assert from "node:assert/strict";
import test from "node:test";
import { pages, parts, tokens, pageSize } from "../src/noto/catalog.ts";
import groups from "../src/noto/emoji.json" with { type: "json" };

test("each Noto emoji selects its own tile", () => {
  assert.equal(pages, 15);
  assert.equal(tokens.length, 450);
  for (const group of groups) assert.equal(group.length, pageSize);
  tokens.forEach((text, id) => {
    assert.match(text, /[\p{Emoji_Presentation}\uFE0F]/u);
    assert.deepEqual(parts(text), [{ text, id }]);
  });
});

test("unsupported emoji sequences remain intact next to rendered emoji", () => {
  const plain = "👍🏽👩‍👩‍👧‍👦🇨🇳❤︎☀";
  assert.deepEqual(parts(plain + "😂"), [
    { text: plain },
    { text: "😂", id: 0 },
  ]);
});

test("preserve unknown tokens, whitespace and excess emoji as plain text", () => {
  const text = " <b> [抖音:../../x]\n" + tokens[0].repeat(70) + " 未完[抖音:";
  const result = parts(text);
  assert.equal(result.map((item) => item.text).join(""), text);
  assert.equal(result.filter((item) => item.id !== undefined).length, 64);
  assert.equal(result[0].text, " <b> [抖音:../../x]\n");
});
