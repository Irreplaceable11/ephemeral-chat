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

const block = 32768;
export function validOffer(o: Offer) {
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
      o.size <= (o.kind === "image" ? 10 : 25) * 1048576 &&
      o.chunks === Math.ceil(o.size / block),
  );
}

class Job {
  offer: Offer;
  file?: File;
  hash = sha256.create();
  parts: Uint8Array<ArrayBuffer>[] = [];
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
}
export class Transfer {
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
      validOffer(offer);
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
    j.hash.destroy();
    j.parts.forEach((part) => part.fill(0));
    j.parts = [];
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
    else this.pump();
  }
  private pump() {
    const j = this.job;
    // Keep roughly 125 ms of chunks in flight, bounded by the protocol window.
    const windowBlocks = Math.min(
      8,
      Math.ceil((this.limits.bulkKbps * 125 * 0.125) / block),
    );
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
    void j.file
      .slice(offset, offset + block)
      .arrayBuffer()
      .then((buffer) => {
        if (this.job !== j) return;
        j.reading = false;
        if (!this.writable()) return;
        check(buffer.byteLength === Math.min(block, j.offer.size - offset));
        const data = new Uint8Array(buffer.byteLength + 21);
        data[0] = 13;
        data.set(decode(j.offer.id, 16), 1);
        new DataView(data.buffer).setUint32(17, j.next++);
        data.set(new Uint8Array(buffer), 21);
        j.hash.update(data.subarray(21));
        this.send(data);
        data.fill(0);
        this.pump();
      })
      .catch(() => {
        if (this.job === j) this.cancel(j.offer.id, "readFailed");
      });
  }
  receive(data: Uint8Array) {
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
      validOffer(offer);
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
      this.send(record(14, { id, next: ++j.next }));
      this.progress(j, j.next);
    } else if (type === 14) {
      check(j.file && payload.next === j.ack + 1 && j.ack < j.next);
      this.progress(j, ++j.ack);
      if (j.ack === offer.chunks) {
        j.finishing = true;
        this.send(
          record(15, { id, size: offer.size, sha256: encode(j.hash.digest()) }),
        );
      } else this.pump();
    } else if (type === 15) {
      check(
        !j.file &&
          j.next === offer.chunks &&
          payload.size === offer.size &&
          payload.sha256 === encode(j.hash.digest()),
      );
      const blob = new Blob(j.parts, {
        type: offer.kind === "image" ? offer.mime : "application/octet-stream",
      });
      this.job = undefined;
      this.emit({ type: "ATTACHMENT", offer, blob, mine: false });
      this.send(record(16, { id }));
    } else {
      check(type === 16 && j.file && j.finishing);
      this.job = undefined;
      this.emit({ type: "ATTACHMENT", offer, mine: true });
    }
  }
  private progress(j: Job, n: number) {
    this.emit({
      type: "PROGRESS",
      id: j.offer.id,
      bytes: Math.min(n * block, j.offer.size),
    });
  }
}
