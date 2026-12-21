import { check } from "../worker/wire.ts";

export type Lane = 0 | 1;
const sequence = (data: ArrayBuffer) => new DataView(data).getUint32(16);

// The existing 20-byte authenticated header already has a direction-wide
// counter. Restore that order BEFORE passing ownership to the crypto worker.
// Transport receipts only release ciphertext, never confirm a file.
export class Stripe {
  private sent = new Map<number, { lane: Lane; data: ArrayBuffer }>();
  private held = new Map<number, ArrayBuffer>();
  private highest = [-1, -1];
  private reported = 0;
  private tx = 0;
  private rx = 0;
  private turn: Lane = 0;
  private gap?: ReturnType<typeof setTimeout>;
  private idle?: ReturnType<typeof setTimeout>;
  private receipt?: ReturnType<typeof setTimeout>;
  private active = false;
  private sendReceipt: (data: ArrayBuffer) => void;
  private lost?: Lane;
  private stalled: (lane: Lane) => void;
  replay: ArrayBuffer[] = [];
  waiting = false;
  constructor(
    stalled: (lane: Lane) => void,
    sendReceipt: (data: ArrayBuffer) => void,
    received = 0,
  ) {
    this.stalled = stalled;
    this.sendReceipt = sendReceipt;
    this.rx = received;
    this.highest[0] = received - 1;
  }
  activate() {
    this.active = true;
    this.watch();
    if (this.rx > this.reported) this.report();
  }
  private watch() {
    // The final frame can go missing without any later frame exposing a
    // gap. Leave time for recovery before the file's 10 s idle deadline.
    if (!this.active || !this.sent.size || this.idle !== undefined) return;
    this.idle = setTimeout(() => {
      this.idle = undefined;
      const first = this.sent.values().next().value;
      if (first) this.stalled(first.lane);
    }, 4500);
  }
  get blocked() {
    return this.waiting || this.sent.size >= 60;
  }
  choose(a: number, b: number): Lane {
    // Prefer the faster drain when the two SCTP windows diverge.
    if (Math.abs(a - b) >= 16384) return a < b ? 0 : 1;
    const lane = this.turn;
    this.turn = lane === 0 ? 1 : 0;
    return lane;
  }
  track(lane: Lane, data: ArrayBuffer) {
    check(!this.blocked && sequence(data) === this.tx);
    if (this.lost === undefined) this.sent.set(this.tx, { lane, data });
    this.tx++;
    this.watch();
  }
  acknowledge(data: ArrayBuffer) {
    const last = new DataView(data).getUint32(0);
    check(last < this.tx);
    if (!this.sent.has(last)) return;
    for (const seq of this.sent.keys()) {
      if (seq > last) break;
      this.sent.delete(seq);
    }
    clearTimeout(this.idle);
    this.idle = undefined;
    this.watch();
  }
  receive(
    lane: Lane,
    data: ArrayBuffer,
    deliver: (frame: ArrayBuffer) => void,
  ) {
    check(
      data.byteLength > 36 && data.byteLength <= 16384 && lane !== this.lost,
    );
    const seq = sequence(data);
    check(seq >= this.rx && seq < this.rx + 60 && !this.held.has(seq));
    if (this.lost === undefined) check(seq > this.highest[lane]);
    this.highest[lane] = seq;
    this.held.set(seq, data);
    if (seq === this.rx) {
      clearTimeout(this.gap);
      this.gap = undefined;
    }
    while (this.held.has(this.rx)) {
      const frame = this.held.get(this.rx)!;
      this.held.delete(this.rx++);
      deliver(frame);
    }
    if (!this.held.size || this.lost !== undefined) {
      clearTimeout(this.gap);
      this.gap = undefined;
    } else if (!this.gap) {
      // Ordered delivery proves that an earlier missing frame is on the
      // other path. Re-evaluate if the head of the gap makes progress.
      this.gap = setTimeout(() => {
        this.gap = undefined;
        this.stalled(this.highest[0] > this.rx ? 1 : 0);
      }, 3000);
    }
    if (this.lost !== undefined || this.rx === this.reported) return;
    if (this.rx - this.reported >= 8) this.report();
    else this.receipt ??= setTimeout(() => this.report(), 200);
  }
  private report() {
    clearTimeout(this.receipt);
    this.receipt = undefined;
    this.reported = this.rx;
    const ack = new ArrayBuffer(4);
    new DataView(ack).setUint32(0, this.rx - 1);
    this.sendReceipt(ack);
  }
  private stopTimers() {
    this.active = false;
    clearTimeout(this.gap);
    clearTimeout(this.idle);
    clearTimeout(this.receipt);
  }
  // Both endpoints freeze the failed lane and exchange its exact last
  // received sequence via authenticated signaling. Keep the survivor's
  // in-flight records and replay only the missing suffix of the lost lane.
  drop(lane: Lane) {
    check(this.lost === undefined);
    this.stopTimers();
    this.lost = lane;
    this.waiting = true;
    return this.highest[lane];
  }
  recover(lane: Lane, last: number) {
    check(
      this.waiting &&
        this.lost === lane &&
        Number.isSafeInteger(last) &&
        last >= -1 &&
        last < this.tx,
    );
    for (const [seq, frame] of this.sent)
      if (frame.lane === lane && seq > last) this.replay.push(frame.data);
    this.sent.clear();
    this.waiting = false;
  }
  close() {
    this.stopTimers();
    this.held.clear();
    this.sent.clear();
    this.replay = [];
  }
}
