import assert from "node:assert/strict";
import test from "node:test";
import groups from "../src/components/emoji.json" with { type: "json" };

test("the native emoji picker has 15 complete pages without duplicates", () => {
  assert.equal(groups.length, 15);
  for (const group of groups) assert.equal(group.length, 30);
  assert.equal(new Set(groups.flat()).size, 450);
});

test("each picker button inserts a single Unicode grapheme", () => {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (const emoji of groups.flat()) {
    assert.match(emoji, /[\p{Emoji_Presentation}\uFE0F]/u);
    assert.equal([...segmenter.segment(emoji)].length, 1, emoji);
  }
});
