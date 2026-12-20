import { sha256 } from "@noble/hashes/sha2.js";
import type { RoomEvent, Kind, Offer } from "../shared";
import { defaultLimits } from "../limits.ts";
import {
  check,
  decode,
  encode,
  fields,
  random,
  read,
  record,
  utf8,
} from "./wire.ts";

export function validOffer(o: Offer, direct = false, block = 32768) {
  fields(o, "id name mime size chunks kind");
  decode(o.id, 16);
  check(o.kind === "file" || o.kind === "image");
  check(
    typeof o.name === "string" &&
      o.name.trim() &&
      !/^\.{1,2}$/.test(o.name) &&
      !/[/\\\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(
        o.name,
      ) &&
      utf8.encode(o.name).length <= 180,
  );
  check(typeof o.mime === "string" && /^[\x20-\x7e]{0,128}$/.test(o.mime));
  if (o.kind === "image") check(/^image\/(jpeg|png|webp)$/.test(o.mime));
  check(
    Number.isSafeInteger(o.size) &&
      o.size > 0 &&
      o.size <=
        (o.kind === "image" ? (direct ? 15 : 10) : direct ? 100 : 25) *
          1048576 &&
      o.chunks === Math.ceil(o.size / block),
  );
}

class Job {
  offer: Offer;
  file?: File;
  hash = sha256.create();
  parts: Uint8Array<ArrayBuffer>[] = [];
  segments: Blob[] = [];
  lastProgress = 0;
  // Direct send: at most 64 send timestamps and one bounded File slice.
  sentAt = new Float64Array(64);
  window = 16;
  bestDelay = Infinity;
  sampleAt = -1;
  sampleAck = 0;
  peakRate = 0;
  // Direct receive: never delay the first or final acknowledgement.
  confirmed = 0;
  ackDue = Infinity;
  slice?: Uint8Array;
  offset = 0;
  next = 0;
  ack = 0;
  accepted = false;
  reading = false;
  finishing = false;
  deadline = performance.now() + 30000;
  constructor(offer: Offer, file?: File) {
    this.offer = offer;
    this.file = file;
  }
  dispose() {
    this.slice?.fill(0);
    this.slice = undefined;
    this.hash.destroy();
    this.parts.forEach((part) => part.fill(0));
    this.parts = [];
    this.segments = [];
    this.file = undefined;
  }
}
export class Transfer {
  blockSize = 32768;
  direct = false;
  batchAcks = false;
  get busy() {
    return !!this.job;
  }
  limits = defaultLimits;
  private exceedsLimit(offer: Offer) {
    return (
      offer.size >
      (offer.kind === "image" ? this.limits.imageMiB : this.limits.fileMiB) *
        1048576
    );
  }
  private job?: Job;
  private cancelled = new Set<string>();
  private send: (data: Uint8Array) => void;
  private emit: (event: RoomEvent) => void;
  private writable: () => boolean;
  constructor(
    send: (data: Uint8Array) => void,
    emit: (event: RoomEvent) => void,
    writable: () => boolean,
  ) {
    this.send = send;
    this.emit = emit;
    this.writable = writable;
  }
  offer(file: File, kind: Kind) {
    const block = this.blockSize;
    if (this.limits.paused)
      return this.emit({
        type: "ERROR",
        message: "sendBusy",
      });
    if (this.job)
      return this.emit({ type: "ERROR", message: "finishTransfer" });
    const offer = {
      id: encode(random(16)),
      kind,
      name: file.name,
      mime: file.type,
      size: file.size,
      chunks: Math.ceil(file.size / block),
    };
    try {
      validOffer(offer, this.direct, block);
      check(!this.exceedsLimit(offer));
    } catch {
      return this.emit({
        type: "ERROR",
        message: "invalidFile",
      });
    }
    this.job = new Job(offer, file);
    this.send(record(10, offer));
    this.emit({ type: "OFFER", offer, mine: true });
  }
  decide(id: string, accept: boolean) {
    const j = this.job;
    if (!j || j.file || j.accepted || j.offer.id !== id) return;
    if (!accept) return this.cancel(id, "declined");
    j.accepted = true;
    j.deadline = performance.now() + 10000;
    this.emit({ type: "TRANSFER_STARTED", id });
    this.send(record(11, { id }));
  }
  private discard(id: string) {
    this.cancelled.add(id);
    if (this.cancelled.size > 64)
      this.cancelled.delete(this.cancelled.values().next().value!);
  }
  cancel(
    id: string,
    reason: import("../messages").MessageKey = "canceled",
    notify = true,
  ) {
    const j = this.job;
    if (!j || j.offer.id !== id) return;
    this.job = undefined;
    this.discard(id);
    j.dispose();
    this.emit({ type: "CANCELLED", id, reason });
    if (notify) this.send(record(12, { id }));
  }
  clear() {
    if (this.job) this.cancel(this.job.offer.id, "interrupted", false);
    this.cancelled.clear();
  }
  tick() {
    const j = this.job;
    if (j && performance.now() >= j.deadline)
      this.cancel(j.offer.id, "timeout");
    else if (j && !j.file && performance.now() >= j.ackDue) this.confirm(j);
    else this.pump();
  }
  private confirm(j: Job) {
    j.confirmed = j.next;
    j.ackDue = Infinity;
    this.send(record(14, { id: j.offer.id, next: j.next }));
  }
  // Estimate a byte budget from acknowledged throughput and the lowest
  // end-to-end ACK delay. Do not let a growing local queue inflate the RTT.
  private adjust(j: Job, next: number) {
    const now = performance.now();
    const delay = now - j.sentAt[(next - 1) % 64];
    j.bestDelay = Math.min(j.bestDelay, delay);
    if (j.sampleAt < 0) {
      j.sampleAt = now;
      j.sampleAck = next;
      return;
    }
    const elapsed = now - j.sampleAt;
    // A single delayed ACK can otherwise collapse the window just before
    // a burst of already delivered data is acknowledged. Sample at least
    // one ACK batch, and let short stalls age out over several samples.
    if (elapsed < 100 || (next - j.sampleAck < 4 && elapsed < 400)) return;
    const blocksPerMs = (next - j.sampleAck) / elapsed;
    j.peakRate = Math.max(blocksPerMs, j.peakRate * 0.75);
    // Probe beyond a full window on a fast path. Keep space for FIN and
    // late control frames in the receiver's 64-entry queue.
    const target = Math.ceil(j.peakRate * (1.5 * j.bestDelay + 100)) + 4;
    j.window = Math.min(
      60,
      j.window * 2,
      Math.floor(1048576 / this.blockSize),
      Math.max(6, Math.ceil(j.window * 0.75), target),
    );
    j.sampleAt = now;
    j.sampleAck = next;
  }
  private pump() {
    const block = this.blockSize;
    const j = this.job;
    // Only relay traffic follows the server's 125 ms bandwidth budget.
    const windowBlocks = this.direct
      ? (j?.window ?? 16)
      : Math.min(8, Math.ceil((this.limits.bulkKbps * 125 * 0.125) / block));
    if (
      !j?.file ||
      j.reading ||
      !j.accepted ||
      j.next >= j.offer.chunks ||
      j.next - j.ack >= windowBlocks ||
      !this.writable()
    )
      return;
    j.reading = true;
    const offset = j.next * block;
    const readSize = this.direct
      ? Math.min(8, windowBlocks - (j.next - j.ack)) * block
      : block;
    if (j.slice) {
      this.flushSlice(j);
      return;
    }
    void j.file
      .slice(offset, offset + readSize)
      .arrayBuffer()
      .then((buffer) => {
        const source = new Uint8Array(buffer);
        if (this.job !== j) {
          source.fill(0);
          return;
        }
        check(buffer.byteLength === Math.min(readSize, j.offer.size - offset));
        j.slice = source;
        j.offset = 0;
        this.flushSlice(j);
      })
      .catch(() => {
        if (this.job === j) this.cancel(j.offer.id, "readFailed");
      });
  }
  private flushSlice(j: Job) {
    const source = j.slice!;
    try {
      while (
        this.job === j &&
        j.offset < source.length &&
        this.writable() &&
        (!this.direct || j.next - j.ack < j.window)
      ) {
        const part = source.subarray(j.offset, j.offset + this.blockSize);
        const data = new Uint8Array(part.byteLength + 21);
        data[0] = 13;
        data.set(decode(j.offer.id, 16), 1);
        if (this.direct) j.sentAt[j.next % 64] = performance.now();
        new DataView(data.buffer).setUint32(17, j.next++);
        data.set(part, 21);
        j.offset += part.length;
        part.fill(0);
        j.hash.update(data.subarray(21));
        try {
          this.send(data);
          // The ordered channel delivers FIN behind the last block. Avoid
          // waiting an extra WAN round trip, but still require ACK then DONE.
          if (
            this.direct &&
            this.batchAcks &&
            this.job === j &&
            j.next === j.offer.chunks
          )
            this.finishSending(j);
        } finally {
          data.fill(0);
        }
      }
    } finally {
      j.reading = false;
    }
    if (j.offset === source.length && this.job === j) {
      j.slice = undefined;
      this.pump();
    }
  }
  private finishSending(j: Job) {
    j.finishing = true;
    this.send(
      record(15, {
        id: j.offer.id,
        size: j.offer.size,
        sha256: encode(j.hash.digest()),
      }),
    );
  }
  receive(data: Uint8Array) {
    const block = this.blockSize;
    if (this.job && performance.now() >= this.job.deadline)
      this.cancel(this.job.offer.id, "timeout");
    const type = data[0];
    check(type >= 10 && type <= 16);
    const payload =
      type === 13 ? { id: encode(data.subarray(1, 17)) } : read(data);
    const id = payload.id as string;
    const bytes = decode(id, 16);
    if (this.cancelled.has(id)) return;
    const j = this.job;
    if (type === 10) {
      const offer = payload as unknown as Offer;
      validOffer(offer, this.direct, block);
      if (this.limits.paused || this.exceedsLimit(offer)) {
        this.discard(id);
        this.send(record(12, { id }));
        return this.emit({
          type: "ERROR",
          message: this.limits.paused ? "receiveBusy" : "overLimit",
        });
      }
      if (j) {
        check(j.file && !j.accepted && id !== j.offer.id);
        const local = decode(j.offer.id, 16);
        const diff = local.findIndex((v, i) => v !== bytes[i]);
        if (local[diff] < bytes[diff]) {
          this.discard(id);
          return this.send(record(12, { id }));
        }
        this.cancel(j.offer.id, "collision");
      }
      this.job = new Job(offer);
      return this.emit({ type: "OFFER", offer, mine: false });
    }
    check(j && j.offer.id === id);
    fields(
      payload,
      (
        {
          11: "id reason",
          12: "id reason",
          14: "id next",
          15: "id size sha256",
        } as Record<number, string>
      )[type] ?? "id",
    );
    if (type === 12) return this.cancel(id, "peerCancelled", false);
    j.deadline = performance.now() + 10000;
    const offer = j.offer;
    if (type === 11) {
      check(j.file && !j.accepted);
      j.accepted = true;
      this.emit({ type: "TRANSFER_STARTED", id });
      return this.pump();
    }
    check(j.accepted);
    if (type === 13) {
      check(
        !j.file &&
          j.next < offer.chunks &&
          data.length === 21 + Math.min(block, offer.size - j.next * block),
      );
      check(
        new DataView(data.buffer, data.byteOffset).getUint32(17) === j.next,
      );
      const part = data.slice(21);
      j.hash.update(part);
      j.parts.push(part);
      if (this.direct && j.parts.length === 32) {
        j.segments.push(new Blob(j.parts));
        j.parts.forEach((part) => part.fill(0));
        j.parts = [];
      }
      j.next++;
      if (
        !this.direct ||
        !this.batchAcks ||
        j.next === 1 ||
        j.next === offer.chunks ||
        j.next - j.confirmed >= 4
      )
        this.confirm(j);
      else if (j.ackDue === Infinity) j.ackDue = performance.now() + 100;
      this.progress(j, j.next);
    } else if (type === 14) {
      const next = payload.next;
      const step = this.direct && this.batchAcks ? 4 : 1;
      check(
        j.file &&
          typeof next === "number" &&
          Number.isSafeInteger(next) &&
          next > j.ack &&
          next <= j.ack + step &&
          next <= j.next,
      );
      if (this.direct) this.adjust(j, next);
      j.ack = next;
      this.progress(j, j.ack);
      if (j.ack === offer.chunks) {
        if (!j.finishing) this.finishSending(j);
      } else this.pump();
    } else if (type === 15) {
      check(
        !j.file &&
          j.next === offer.chunks &&
          payload.size === offer.size &&
          payload.sha256 === encode(j.hash.digest()),
      );
      const blob = new Blob([...j.segments, ...j.parts], {
        type: offer.kind === "image" ? offer.mime : "application/octet-stream",
      });
      this.job = undefined;
      this.discard(id);
      j.dispose();
      this.emit({ type: "ATTACHMENT", offer, blob, mine: false });
      this.send(record(16, { id }));
    } else {
      check(type === 16 && j.file && j.finishing && j.ack === offer.chunks);
      this.job = undefined;
      this.discard(id);
      j.dispose();
      this.emit({ type: "ATTACHMENT", offer, mine: true });
    }
  }
  private progress(j: Job, n: number) {
    const block = this.blockSize;
    const now = performance.now();
    if (this.direct && now - j.lastProgress < 100 && n < j.offer.chunks) return;
    j.lastProgress = now;
    this.emit({
      type: "PROGRESS",
      id: j.offer.id,
      bytes: Math.min(n * block, j.offer.size),
    });
  }
}
