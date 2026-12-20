import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { check, decode, encode, read, utf8 } from "./wire.ts";
import { Transfer } from "./transfer.ts";
import type { DirectConfig, RoomEvent } from "../shared";

function fileId(data: Uint8Array) {
  return data[0] === 13 ? data.slice(1, 17) : decode(read(data).id, 16);
}

// One serial queue per direction. Counters never reset on file cancellation.
export class Cipher {
  private counter = 0;
  private seed: Uint8Array;
  private info: Uint8Array;
  private closed = false;
  constructor(seed: Uint8Array, id: string, role: string) {
    this.info = utf8.encode("pianyu/dc/2/" + id + "/" + role);
    // Never retain the common handshake secret in either direction.
    this.seed = hkdf(sha256, seed, decode(id, 16), this.info, 32);
  }
  close() {
    this.closed = true;
    this.seed.fill(0);
  }
  async process(input: Uint8Array<ArrayBuffer>, encrypt: boolean) {
    check(!this.closed && this.counter < 2 ** 32 && input.length <= 32825);
    const id = encrypt ? fileId(input) : input.slice(0, 16);
    const header = new Uint8Array(20);
    header.set(id);
    new DataView(header.buffer).setUint32(16, this.counter++);
    if (!encrypt)
      check(input.length > 36 && header.every((x, i) => x === input[i]));
    // Every ordered record consumes a chain step, including late blocks
    // discarded after a cancellation. Authentication errors close the channel.
    const step = hkdf(sha256, this.seed, header, this.info, 64);
    this.seed.fill(0);
    this.seed.set(step.subarray(32));
    let pending: Promise<CryptoKey>;
    try {
      pending = crypto.subtle.importKey(
        "raw",
        step.subarray(0, 32) as Uint8Array<ArrayBuffer>,
        "AES-GCM",
        false,
        [encrypt ? "encrypt" : "decrypt"],
      );
    } finally {
      step.fill(0);
    }
    const key = await pending;
    check(!this.closed);
    const iv = new Uint8Array(12);
    iv.set(header.subarray(16), 8);
    const params = { name: "AES-GCM", iv, additionalData: header };
    if (encrypt) {
      const sealed = await crypto.subtle.encrypt(params, key, input);
      const out = new Uint8Array(20 + sealed.byteLength);
      out.set(header);
      out.set(new Uint8Array(sealed), 20);
      return out;
    }
    const data = new Uint8Array(
      await crypto.subtle.decrypt(params, key, input.subarray(20)),
    );
    try {
      check(!this.closed && encode(fileId(data)) === encode(id));
    } catch (error) {
      data.fill(0);
      throw error;
    }
    return data;
  }
}

export class Direct {
  private local = false;
  private remote = false;
  private early: ArrayBuffer[] = [];
  get ready() {
    return this.local && this.remote;
  }
  negotiate(out: boolean, value: string) {
    const size = Number(value);
    check(Number.isSafeInteger(size) && size >= 4096 && size <= 32768);
    if (out) {
      check(!this.local);
      this.local = true;
    } else {
      check(!this.remote);
      this.remote = true;
    }
    this.transfer.blockSize = Math.min(this.transfer.blockSize, size);
    if (this.ready) {
      for (const data of this.early) this.receive(data);
      this.early = [];
    }
  }
  readonly transfer: Transfer;
  readonly id: string;
  private tx: Cipher;
  private rx: Cipher;
  private sending = Promise.resolve();
  private receiving = Promise.resolve();
  private credits = 0;
  private plaintext = new Set<Uint8Array>();
  private queued = 0;
  private closed = false;
  private emit: (e: RoomEvent) => void;
  private fail: () => void;
  constructor(
    id: string,
    seed: Uint8Array,
    role: string,
    limits: DirectConfig,
    emit: (e: RoomEvent) => void,
    fail: () => void,
  ) {
    this.id = id;
    this.emit = emit;
    this.fail = fail;
    try {
      this.tx = new Cipher(seed, id, role);
      this.rx = new Cipher(seed, id, role === "A" ? "B" : "A");
    } finally {
      seed.fill(0);
    }
    this.transfer = new Transfer(
      (data) => this.send(data),
      (e) => {
        if (e.type === "ATTACHMENT" || e.type === "OFFER")
          emit({ ...e, direct: true });
        else emit(e);
      },
      () => !this.closed && this.credits < 16,
    );
    this.transfer.direct = true;
    this.transfer.limits = {
      ...this.transfer.limits,
      fileMiB: limits.fileMiB,
      imageMiB: limits.imageMiB,
    };
  }
  close() {
    this.early = [];
    this.closed = true;
    this.tx.close();
    this.rx.close();
    for (const frame of this.plaintext) frame.fill(0);
    this.plaintext.clear();
    this.transfer.clear();
  }
  drain() {
    if (this.credits > 0) this.credits--;
    this.transfer.tick();
  }
  private send(data: Uint8Array) {
    if (this.closed) return;
    if (++this.credits > 64) return this.fail();
    const copy = data.slice();
    this.plaintext.add(copy);
    this.sending = this.sending
      .then(async () => {
        if (this.closed) return;
        const out = await this.tx.process(copy, true);
        if (!this.closed)
          this.emit({ type: "FRAME", id: this.id, data: out.buffer });
      })
      .catch(() => {
        if (!this.closed) this.fail();
      })
      .finally(() => {
        copy.fill(0);
        this.plaintext.delete(copy);
      });
  }
  receive(data: ArrayBuffer) {
    if (!this.ready) {
      if (this.early.length >= 4 || data.byteLength > 32825) return this.fail();
      this.early.push(data);
      return;
    }
    if (++this.queued > 64 || data.byteLength > 32825) return this.fail();
    this.receiving = this.receiving
      .then(async () => {
        if (this.closed) return;
        const plain = await this.rx.process(new Uint8Array(data), false);
        try {
          if (this.closed) return;
          this.transfer.receive(plain);
        } finally {
          plain.fill(0);
        }
        this.queued--;
        this.emit({ type: "CONSUMED", id: this.id });
      })
      .catch(() => {
        if (!this.closed) this.fail();
      });
  }
}
