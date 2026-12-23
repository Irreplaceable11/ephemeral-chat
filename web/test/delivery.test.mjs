import test from "node:test";
import assert from "node:assert/strict";
import {
  flushTexts,
  incomingIndex,
  interrupted,
  retryWindow,
} from "../src/session/delivery.ts";

const queued = (id) => ({
  id,
  order: 1,
  mine: true,
  text: "same text",
  status: "queued",
  delivery: {
    deadline: retryWindow,
    until: 1000 + retryWindow,
    attempted: false,
  },
});

test("both views converge for uneven queues, concurrent replies and gaps", () => {
  const creator = [1, 2, 5].map((order) => ({ id: "A" + order, order }));
  const guest = [1, 3, 4, 5].map((order) => ({ id: "B" + order, order }));
  for (const host of [true, false]) {
    const rows = [...(host ? creator : guest), { divider: "restored" }];
    for (const msg of host ? guest : creator) {
      rows.splice(incomingIndex(rows, msg.order, host), 0, msg);
    }
    assert.deepEqual(
      rows.filter((x) => x.order).map((x) => x.id),
      ["A1", "B1", "A2", "B3", "B4", "A5", "B5"],
    );
  }
});

test("a retry retains the logical order of the original submission", () => {
  const item = { ...queued("id"), order: 23 };
  const sent = [];
  for (const now of [1, 2000]) {
    flushTexts([item], now, now, true, (cmd) => sent.push(cmd.order));
    interrupted(item, true);
  }
  assert.deepEqual(sent, [23, 23]);
});

test("reconnect reuses IDs only for retained unconfirmed texts", () => {
  const rows = [
    queued("a"),
    queued("b"),
    queued("c"),
    { offer: {}, mine: true },
  ];
  const sent = [];
  const flush = (ready) =>
    flushTexts(rows, 1, 1001, ready, (m) => sent.push(m.id));
  flush(true);
  flush(true);
  assert.deepEqual(sent, ["a", "b", "c"]);
  rows.shift();
  rows[0].delivery = undefined;
  rows[0].status = "delivered";
  for (const row of rows) interrupted(row, true);
  flush(false);
  assert.equal(sent.length, 3);
  flush(true);
  assert.deepEqual(sent, ["a", "b", "c", "c"]);
  interrupted(rows[1], false);
  assert.equal(rows[1].status, "unknown");
  assert.equal(rows[0].status, "delivered");
  assert.equal(flush(true), false);
  assert.equal(sent.length, 4);
});

test("120 seconds is a hard cutoff including sleep and repeated reconnects", () => {
  for (const [now, wall] of [
    [120000, 1001],
    [1, 121000],
  ]) {
    const first = queued("a");
    flushTexts([first], 0, 1000, true, () => {});
    interrupted(first, true);
    flushTexts([first], 1, 1001, true, () => {});
    interrupted(first, true);
    const second = queued("b");
    assert.equal(
      flushTexts([first, second], now, wall, true, assert.fail),
      false,
    );
    assert.equal(first.status, "unknown");
    assert.equal(second.status, "notSent");
    assert.equal(first.delivery, undefined);
  }
});

test("recovery paces a backlog and leaves room for receipts", () => {
  const rows = Array.from({ length: 20 }, (_, i) => queued(String(i)));
  const sent = [];
  const flush = () => flushTexts(rows, 1, 1001, true, (m) => sent.push(m.id));
  flush();
  assert.equal(sent.length, 4);
  flush();
  flush();
  assert.equal(sent.length, 8);
  rows[0].delivery = undefined;
  flush();
  assert.deepEqual(
    sent,
    rows.slice(0, 9).map((m) => m.id),
  );
});
