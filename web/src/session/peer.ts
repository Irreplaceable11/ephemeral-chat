import type { Command, DirectConfig, DirectState, Signal } from "../shared";
import { directPromptMs } from "../shared.ts";
import { check, encode, random } from "../worker/wire.ts";
import type { QueueTrial } from "./queueTrial.ts";
import { Stripe, type Lane } from "./stripe.ts";

const normalQueue = { high: 256 * 1024, low: 64 * 1024 };
const smallQueue = { high: 48 * 1024, low: 16 * 1024 };

export function validateSDP(sdp: string) {
  const lines = sdp.split(/\r?\n/);
  const media = lines.filter((l) => l.startsWith("m="));
  const fingerprints = lines.filter((l) => l.startsWith("a=fingerprint:"));
  const candidates = lines.filter((l) => l.startsWith("a=candidate:"));
  check(
    candidates.length <= 32 && candidates.every((line) => line.length <= 1026),
  );
  check(
    sdp.length <= 16384 &&
      media.length === 1 &&
      /^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/.test(media[0]),
  );
  check(
    fingerprints.length === 1 &&
      /^a=fingerprint:sha-256 (?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(
        fingerprints[0],
      ),
  );
}
type Failure = "directSignal" | "directStun" | "directIce" | "directChannel";
type IceProgress = {
  described: boolean;
  local: number;
  remote: number;
  stun: boolean;
  mapped: boolean;
  errors: number;
  rejected: number;
  iceReady: boolean;
  localEnd: boolean;
  remoteEnd: boolean;
};
export function failureStage(progress: IceProgress): Failure {
  if (progress.iceReady) return "directChannel";
  if (!progress.described) return "directSignal";
  if (progress.stun && !progress.mapped) return "directStun";
  return "directIce";
}
type Hooks = {
  post: (command: Command) => unknown;
  update: (
    state: DirectState,
    id: string,
    rtt?: number,
    dual?: boolean,
  ) => void;
  failed: (reason?: Failure) => void;
  available: () => boolean;
};
export class Peer {
  private hooks: Hooks;
  private state: DirectState = "relay";
  private id = "";
  private config?: DirectConfig;
  private host = false;
  private nextPrompt = 0;
  private awaitingGrant = false;
  private expires = Infinity;
  private timer?: ReturnType<typeof setTimeout>;
  private stats?: ReturnType<typeof setInterval>;
  private pc?: RTCPeerConnection;
  private dc?: RTCDataChannel;
  private stripe?: Stripe;
  private extra?: {
    pc: RTCPeerConnection;
    dc?: RTCDataChannel;
    apply?: (s: Signal) => void;
    remote: boolean;
  };
  private laneTimer?: ReturnType<typeof setTimeout>;
  private offerer = false;
  private dual = false;
  private lost?: Lane;
  private received = 0;
  private queue = normalQueue;
  private queuedSince?: number;
  private queuedBytes = 0;
  private fastDrains = 0;
  private trial?: QueueTrial;
  private trialIndex = 0;
  private pending: ArrayBuffer[] = [];
  private inbound = 0;
  private remoteReady = false;
  private apply?: (s: Signal) => void;
  private attempts = 0;
  private failures = 0;
  private fallbacks = 0;
  private progress?: IceProgress;
  constructor(hooks: Hooks) {
    this.hooks = hooks;
  }
  enable(config: DirectConfig, host: boolean) {
    this.config = config;
    this.host = host;
  }
  disable() {
    this.close(false);
    this.config = undefined;
  }
  private set(state: DirectState, timeout = 0) {
    clearTimeout(this.timer);
    this.state = state;
    this.expires = timeout ? performance.now() + timeout : Infinity;
    if (timeout) this.timer = setTimeout(() => this.close(true, true), timeout);
    this.hooks.update(state, this.id);
  }
  private send(p2p: string, value = "") {
    this.hooks.post({ type: "SIGNAL", signal: { p2p, id: this.id, value } });
  }
  close(notify = true, failed = false) {
    if (!this.id) return;
    const stage =
      this.state === "connecting" && this.progress
        ? failureStage(this.progress)
        : undefined;
    if (notify) this.send("stop");
    this.id = "";
    this.endTrial(false);
    this.trialIndex = 0;
    clearInterval(this.stats);
    clearTimeout(this.laneTimer);
    this.stripe?.close();
    this.stripe = undefined;
    this.received = 0;
    this.dual = false;
    this.lost = undefined;
    const extra = this.extra;
    this.extra = undefined;
    const pc = this.pc;
    this.pc = undefined;
    if (extra && extra.pc !== pc) extra.pc.close();
    this.dc?.close();
    pc?.close();
    this.dc = undefined;
    this.apply = undefined;
    this.inbound = 0;
    this.pending = [];
    this.remoteReady = false;
    this.awaitingGrant = false;
    if (failed) {
      if (this.state === "connecting" || this.state === "direct") {
        if (this.state === "connecting") this.failures++;
        this.fallbacks++;
        performance.measure("pianyu:fallback", {
          start: performance.now(),
          detail: {
            count: this.fallbacks,
            setupFailureRate: this.failures / this.attempts,
            stage: stage ?? "closed",
            ...this.progress,
          },
        });
      }
      this.hooks.failed(stage);
    }
    this.progress = undefined;
    this.set("relay");
  }
  request() {
    if (!this.config || this.id || !this.hooks.available()) return;
    this.id = encode(random(16));
    this.set("requesting", directPromptMs);
    this.send("request");
  }
  accept() {
    if (
      this.state !== "incoming" ||
      this.awaitingGrant ||
      !this.hooks.available()
    )
      return;
    if (performance.now() >= this.expires) return this.close();
    this.awaitingGrant = true;
    this.send("accept");
  }
  signal(s: Signal) {
    if (!this.config) return;
    if (this.id && performance.now() >= this.expires)
      return this.close(true, true);
    if (s.p2p === "request") {
      if (!this.hooks.available()) {
        this.hooks.post({
          type: "SIGNAL",
          signal: { id: s.id, p2p: "stop", value: "" },
        });
        return;
      }
      if (this.state === "requesting") {
        if (this.host) return;
        this.id = s.id;
        this.set("incoming");
        this.accept();
        return;
      }
      if (this.id) return;
      if (performance.now() < this.nextPrompt) {
        this.hooks.post({
          type: "SIGNAL",
          signal: { id: s.id, p2p: "stop", value: "" },
        });
        return;
      }
      this.nextPrompt = performance.now() + directPromptMs;
      this.id = s.id;
      this.set("incoming", directPromptMs);
      return;
    }
    if (!this.id || s.id !== this.id) return;
    if (s.p2p === "stop") return this.close(false, this.state !== "incoming");
    if (
      (s.p2p === "accept" && this.state === "requesting") ||
      (s.p2p === "granted" && this.state === "incoming" && this.awaitingGrant)
    ) {
      if (!this.hooks.available()) return this.close();
      this.awaitingGrant = false;
      this.offerer = s.p2p === "accept";
      return this.connect(this.offerer);
    }
    if (s.p2p === "stripe") {
      if (this.pc && !this.remoteReady && !this.stripe && s.value === "1")
        this.stripe = new Stripe(
          (lane) => this.drop(lane),
          (ack) => {
            try {
              this.dc!.send(ack);
            } catch {
              return this.drop(0);
            }
            if (this.dual) {
              try {
                this.extra!.dc!.send(ack);
              } catch {
                this.drop(1);
              }
            }
          },
          this.received,
        );
      return;
    }
    if (s.p2p.startsWith("lane-")) {
      if (!this.stripe || this.state !== "direct") return;
      if (s.p2p === "lane-drop") {
        const m = /^([01]):(-1|0|[1-9]\d{0,9})$/.exec(s.value);
        if (!m) return this.close(true, true);
        return this.drop(Number(m[1]) as Lane, Number(m[2]));
      }
      if (!this.extra || this.lost !== undefined) return;
      if (s.p2p === "lane-ready") {
        if (s.value !== "1") return this.drop(1);
        this.extra.remote = true;
        this.openExtra();
      } else this.extra.apply?.({ ...s, p2p: s.p2p.slice(5) });
      return;
    }
    if (s.p2p === "ready" && this.pc) {
      this.remoteReady = true;
      this.open();
      return;
    }
    this.apply?.(s);
  }
  private open() {
    if (performance.now() >= this.expires) return this.close(true, true);
    if (
      !this.remoteReady ||
      this.dc?.readyState !== "open" ||
      this.state !== "connecting"
    )
      return;
    this.set("direct");
    if (this.stripe) {
      this.laneTimer = setTimeout(() => this.drop(1), this.config!.timeout);
      this.connect(this.offerer, true);
    }
  }
  private openExtra() {
    if (
      this.dual ||
      !this.extra?.remote ||
      this.extra.dc?.readyState !== "open"
    )
      return;
    clearTimeout(this.laneTimer);
    this.dual = true;
    this.hooks.update("direct", this.id, undefined, true);
    performance.mark("pianyu:dual");
    this.stripe!.activate();
    this.flush();
  }
  private drop(lane: Lane, remoteLast?: number) {
    const stripe = this.stripe;
    if (!stripe || this.state !== "direct") return this.close(true, true);
    if (this.lost === undefined) {
      if (lane === 0 && !this.dual) return this.close(true, true);
      this.dual = false;
      this.lost = lane;
      const failed = lane === 0 ? this.pc : this.extra?.pc;
      if (lane === 0) {
        this.pc = this.extra!.pc;
        this.dc = this.extra!.dc;
        this.apply = undefined;
      } else this.extra = undefined;
      this.hooks.update("direct", this.id);
      failed?.close();
      this.setQueue(this.dc!, normalQueue);
      this.send("lane-drop", lane + ":" + stripe.drop(lane));
      clearTimeout(this.laneTimer);
      this.laneTimer = setTimeout(() => this.close(true, true), 6000);
      performance.mark("pianyu:single", { detail: { lost: lane } });
    } else if (this.lost !== lane) return this.close(true, true);
    if (remoteLast !== undefined) {
      try {
        stripe.recover(lane, remoteLast);
      } catch {
        return this.close(true, true);
      }
      clearTimeout(this.laneTimer);
      this.flush();
    }
  }
  consumed(id: string) {
    if (id === this.id) this.inbound--;
  }
  // Only the dedicated benchmark build calls these hooks. No URL or peer
  // signal can select a queue policy in the normal client.
  startTrial(Trial: typeof QueueTrial, bytes: number) {
    const dc = this.dc;
    if (!dc || !this.pc || this.state !== "direct") return;
    const trial = (this.trial = new Trial(
      this.trialIndex++,
      bytes,
      this.pc,
      dc,
      () => this.pending.length,
    ));
    this.setQueue(dc, trial.policy === "small" ? smallQueue : normalQueue);
    this.flush();
  }
  endTrial(delivered: boolean) {
    this.trial?.finish(delivered);
    this.trial = undefined;
  }
  private setQueue(dc: RTCDataChannel, queue: typeof normalQueue) {
    this.queue = queue;
    dc.bufferedAmountLowThreshold = queue.low;
    if (this.extra?.dc && this.dual)
      this.extra.dc.bufferedAmountLowThreshold = queue.low;
    this.queuedSince = undefined;
    this.fastDrains = 0;
  }
  frame(id: string, data: ArrayBuffer) {
    if (id !== this.id || !this.dc) return;
    if (this.pending.length >= 64 || data.byteLength > 32825)
      return this.close(true, true);
    this.pending.push(data);
    this.flush();
  }
  private flush() {
    const dc = this.dc;
    if (!dc || dc.readyState !== "open") return;
    const adaptive = !this.trial || this.trial.policy === "auto";
    if (adaptive && this.queuedSince !== undefined) {
      const now = performance.now();
      const elapsed = now - this.queuedSince;
      if (this.queue === normalQueue && elapsed >= 1000) {
        // A fast path can also stay above the low mark if ACKs replenish
        // it continuously. Account for data drained during that interval.
        const drained = this.queuedBytes - dc.bufferedAmount;
        if (drained * 1000 <= normalQueue.high * elapsed) {
          this.setQueue(dc, smallQueue);
        } else {
          this.queuedSince =
            dc.bufferedAmount > this.queue.low ? now : undefined;
          this.queuedBytes = dc.bufferedAmount;
        }
      } else if (dc.bufferedAmount <= this.queue.low) {
        this.queuedSince = undefined;
        if (this.queue === smallQueue) {
          this.fastDrains = elapsed < 100 ? this.fastDrains + 1 : 0;
          if (this.fastDrains >= 2) this.setQueue(dc, normalQueue);
        }
      }
    }
    const stripe = this.stripe;
    while ((stripe?.replay.length || this.pending.length) && !stripe?.blocked) {
      const retry = !!stripe?.replay.length;
      const frame = retry ? stripe!.replay[0] : this.pending[0];
      const other = this.dual ? this.extra?.dc : undefined;
      const useExtra =
        other &&
        frame.byteLength > 4096 &&
        stripe!.choose(dc.bufferedAmount, other.bufferedAmount) === 1;
      const target = useExtra ? other : dc;
      if (target.bufferedAmount >= this.queue.high) break;
      try {
        target.send(frame);
      } catch {
        if (this.dual) return this.drop(useExtra ? 1 : 0);
        return this.close(true, true);
      }
      if (retry) {
        stripe!.replay.shift();
        continue;
      }
      this.pending.shift();
      try {
        stripe?.track(useExtra || this.lost === 0 ? 1 : 0, frame);
        // A shrinking ACK window can sustain a backlog below 256 KiB.
        // Only count full small queues when detecting fast recovery.
        if (!useExtra && adaptive && this.queuedSince !== undefined) {
          this.queuedBytes += frame.byteLength;
        } else if (
          !useExtra &&
          adaptive &&
          (this.queue === normalQueue
            ? dc.bufferedAmount > this.queue.low
            : dc.bufferedAmount >= this.queue.high)
        ) {
          this.queuedSince = performance.now();
          this.queuedBytes = dc.bufferedAmount;
        }
      } catch {
        return this.close(true, true);
      }
      this.hooks.post({ type: "DRAIN", id: this.id });
    }
  }
  private drained(dc: RTCDataChannel) {
    if (dc !== this.dc || dc.bufferedAmount > dc.bufferedAmountLowThreshold)
      return;
    this.flush();
  }
  private connect(offerer: boolean, secondary = false) {
    if (!secondary) this.attempts++;
    const config = this.config!;
    const progress: IceProgress = {
      described: false,
      local: 0,
      remote: 0,
      stun: config.stun.length > 0,
      mapped: false,
      errors: 0,
      rejected: 0,
      iceReady: false,
      localEnd: false,
      remoteEnd: false,
    };
    if (!secondary) {
      this.progress = progress;
      this.set("connecting", config.timeout);
    }
    const send = (name: string, value = "") =>
      this.send(secondary ? "lane-" + name : name, value);
    const start = performance.now();
    let gathering = start,
      checking = start,
      first = true;
    try {
      const pc = new RTCPeerConnection({
        iceServers: config.stun.map((urls) => ({ urls })),
        iceCandidatePoolSize: 0,
      });
      if (secondary) this.extra = { pc, remote: false };
      else this.pc = pc;
      const live = () => (secondary ? this.extra?.pc === pc : this.pc === pc);
      const fail = () => {
        if (live()) this.drop(secondary ? 1 : 0);
      };
      // A failed STUN route is not a failed connection. Other interfaces,
      // IPv6 and host candidates may still work. Never retain error URLs.
      pc.onicecandidateerror = () => {
        if (live()) progress.errors++;
      };
      const iceReady = () => {
        if (progress.iceReady || !live()) return;
        progress.iceReady = true;
        performance.measure("pianyu:ice-check", {
          start: checking,
          detail: { ...progress },
        });
      };
      let embeddedLocal = false,
        embeddedRemote = false;
      const checkEmpty = () => {
        if (
          !live() ||
          !progress.localEnd ||
          !progress.remoteEnd ||
          !progress.described ||
          progress.iceReady
        )
          return;
        if (
          (!progress.local && !embeddedLocal) ||
          (!progress.remote && !embeddedRemote)
        )
          fail();
      };
      const dc = pc.createDataChannel("pianyu/1", {
        ordered: true,
        negotiated: true,
        id: 0,
      });
      dc.binaryType = "arraybuffer";
      if (secondary) {
        this.extra!.dc = dc;
        dc.bufferedAmountLowThreshold = this.queue.low;
      } else {
        this.dc = dc;
        this.setQueue(dc, normalQueue);
      }
      dc.onbufferedamountlow = () => {
        if (!live()) return;
        if (secondary && this.dual) this.flush();
        else this.drained(dc);
      };
      dc.onerror = dc.onclose = fail;
      pc.ondatachannel = fail;
      dc.onopen = () => {
        if (!live()) return;
        iceReady();
        const max = pc.sctp?.maxMessageSize;
        if (!max || max < 4153) return fail();
        if (secondary) {
          if (max < 16384) return fail();
          send("ready", "1");
          this.openExtra();
          return;
        }
        performance.measure("pianyu:dc-open", { start });
        // Keep each complete SCTP user message within 16 KiB (RFC 8831).
        this.send("stripe", "1");
        this.send("ready", String(Math.min(16384, max) - 57));
        this.open();
        if (!live()) return;
        this.stats = setInterval(() => {
          const current = this.pc;
          if (!current) return;
          void current
            .getStats()
            .then((report) => {
              if (this.pc !== current || this.state !== "direct") return;
              report.forEach((r) => {
                if (
                  r.type === "candidate-pair" &&
                  r.nominated &&
                  r.state === "succeeded" &&
                  typeof r.currentRoundTripTime === "number"
                ) {
                  const ms = Math.round(r.currentRoundTripTime * 1000);
                  this.hooks.update("direct", this.id, ms, this.dual);
                  performance.clearMeasures("pianyu:rtc");
                  performance.measure("pianyu:rtc", {
                    start,
                    detail: {
                      ms,
                      buffer: this.dc?.bufferedAmount,
                      secondary: this.dual
                        ? this.extra?.dc?.bufferedAmount
                        : undefined,
                      queued: this.pending.length,
                      inbound: this.inbound,
                      ...progress,
                    },
                  });
                }
              });
            })
            .catch(() => {});
        }, 2000);
      };
      dc.onmessage = (e) => {
        if (!live()) return;
        try {
          check(e.data instanceof ArrayBuffer && e.data.byteLength <= 32825);
          const deliver = (data: ArrayBuffer) => {
            check(++this.inbound <= 64);
            this.received++;
            if (first) {
              performance.measure("pianyu:first-packet", { start });
              first = false;
            }
            this.hooks.post({ type: "FRAME", id: this.id, data });
          };
          if (!this.stripe) return deliver(e.data);
          if (e.data.byteLength === 4) {
            this.stripe.acknowledge(e.data);
            return this.flush();
          }
          this.stripe.receive(secondary ? 1 : 0, e.data, deliver);
        } catch {
          this.close(true, true);
        }
      };
      pc.onconnectionstatechange = () => {
        if (["failed", "closed", "disconnected"].includes(pc.connectionState))
          fail();
      };
      pc.oniceconnectionstatechange = () => {
        if (!live()) return;
        if (
          ["disconnected", "failed", "closed"].includes(pc.iceConnectionState)
        )
          fail();
        if (pc.iceConnectionState === "checking") checking = performance.now();
        if (
          pc.iceConnectionState === "connected" ||
          pc.iceConnectionState === "completed"
        )
          iceReady();
      };
      pc.onicegatheringstatechange = () => {
        if (!live()) return;
        if (pc.iceGatheringState === "gathering") gathering = performance.now();
        if (pc.iceGatheringState === "complete")
          performance.measure("pianyu:ice-gather", { start: gathering });
      };
      let described = false;
      pc.onicecandidate = (e) => {
        if (!live() || progress.localEnd) return;
        if (!e.candidate || !e.candidate.candidate) {
          progress.localEnd = true;
          send("ice-end");
          checkEmpty();
          return;
        }
        if (++progress.local > 32 || e.candidate.candidate.length > 1024)
          return fail();
        if (
          e.candidate.type === "srflx" ||
          / typ srflx(?: |$)/.test(e.candidate.candidate)
        )
          progress.mapped = true;
        send("ice", e.candidate.candidate);
      };
      const describe = async () => {
        if (!live()) return;
        await pc.setLocalDescription();
        if (!live()) return;
        const { type, sdp } = pc.localDescription!;
        validateSDP(sdp);
        embeddedLocal = /^a=candidate:/m.test(sdp);
        if (/^a=candidate:.* typ srflx(?: |$)/m.test(sdp))
          progress.mapped = true;
        send(type, sdp);
        checkEmpty();
      };
      const early: string[] = [];
      const added = new Set<string>();
      const add = async (candidate: string) => {
        if (!live() || added.has(candidate)) return;
        added.add(candidate);
        if (!candidate) {
          progress.remoteEnd = true;
          await pc.addIceCandidate(null);
          checkEmpty();
          return;
        }
        try {
          await pc.addIceCandidate({ candidate, sdpMLineIndex: 0 });
        } catch (error) {
          // One unusable address must not suppress a working second family.
          if (!(
            error instanceof DOMException && error.name === "OperationError"
          ))
            throw error;
          progress.rejected++;
        }
      };
      let chain = offerer ? describe().catch(fail) : Promise.resolve();
      let ended = false;
      const apply = (s: Signal) => {
        if (s.p2p === "ice") {
          if (
            ended ||
            ++progress.remote > 32 ||
            s.value.length > 1024 ||
            /[\r\n\0]/.test(s.value) ||
            !s.value.startsWith("candidate:")
          )
            return fail();
        } else if (s.p2p === "ice-end") {
          if (ended || s.value !== "") return fail();
          ended = true;
        } else {
          if (described || s.p2p !== (offerer ? "answer" : "offer"))
            return fail();
          described = true;
        }
        chain = chain
          .then(async () => {
            if (!live()) return;
            if (s.p2p === "ice" || s.p2p === "ice-end") {
              if (!pc.remoteDescription) early.push(s.value);
              else await add(s.value);
              return;
            }
            validateSDP(s.value);
            await pc.setRemoteDescription({
              type: offerer ? "answer" : "offer",
              sdp: s.value,
            });
            if (!live()) return;
            progress.described = true;
            embeddedRemote = /^a=candidate:/m.test(s.value);
            for (const line of s.value.split(/\r?\n/))
              if (line.startsWith("a=candidate:")) added.add(line.slice(2));
            for (const candidate of early) {
              if (live()) await add(candidate);
            }
            early.length = 0;
            if (!offerer) await describe();
            if (live()) performance.measure("pianyu:negotiation", { start });
          })
          .catch(fail);
      };
      if (secondary) this.extra!.apply = apply;
      else this.apply = apply;
    } catch {
      if (secondary) this.drop(1);
      else this.close(true, true);
    }
  }
}
