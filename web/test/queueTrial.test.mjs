import test from "node:test";
import assert from "node:assert/strict";
import { QueueTrial } from "../src/session/queueTrial.ts";

test("benchmark uses the selected pair, excludes addresses and distinguishes missing retransmits from zero", async (t) => {
  let sample,
    cleared = 0;
  t.mock.method(globalThis, "setInterval", (fn) => (sample = fn));
  t.mock.method(globalThis, "clearInterval", () => cleared++);
  const name = "pianyu:queue-trial";
  t.after(() => performance.clearMeasures(name));
  const report = new Map([
    ["transport", { type: "transport", selectedCandidatePairId: "p" }],
    [
      "other",
      { type: "candidate-pair", nominated: true, currentRoundTripTime: 1 },
    ],
    [
      "p",
      {
        id: "p",
        localCandidateId: "a",
        remoteCandidateId: "b",
        currentRoundTripTime: 0.09,
      },
    ],
    ["a", { address: "2001:db8::1", protocol: "udp", candidateType: "host" }],
    ["b", { address: "example.local", candidateType: "host" }],
  ]);
  const pc = { getStats: async () => report };
  const dc = { bufferedAmount: 8192, bufferedAmountLowThreshold: 16384 };
  for (const [i, policy] of ["default", "small", "auto"].entries()) {
    if (i)
      report.set("sctp", {
        type: "sctp-transport",
        retransmittedPacketsSent: 8,
      });
    const trial = new QueueTrial(i, 1024, pc, dc, () => 3);
    await Promise.resolve();
    if (i === 2) report.get("sctp").retransmittedPacketsSent += 3;
    for (let n = 0; n < 10; n++) sample();
    await Promise.resolve();
    trial.finish(i !== 0);
    const { detail } = performance.getEntriesByName(name).at(-1);
    assert.equal(detail.policy, policy);
    assert.deepEqual(detail.routes, ["udp/host/v6/host/?"]);
    assert.doesNotMatch(JSON.stringify(detail), /2001:db8|example.local/);
    assert.equal(detail.rttMs, 90);
    assert.equal(detail.retransmittedPackets, [null, 0, 3][i]);
    assert.equal(detail.busy, 10);
    if (!i) assert.equal(detail.KiBs, null);
  }
  assert.equal(cleared, 3);
});
