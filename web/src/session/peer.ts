import type { Command, DirectConfig, DirectState, Signal } from "../shared";
import { check, encode, random } from "../worker/wire.ts";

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
  update: (state: DirectState, id: string, rtt?: number) => void;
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
  private highWater = 262144;
  private fullSince?: number;
  private fastDrains = 0;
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
    clearInterval(this.stats);
    const pc = this.pc;
    this.pc = undefined;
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
    this.set("requesting", 30000);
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
      this.nextPrompt = performance.now() + 30000;
      this.id = s.id;
      this.set("incoming", 30000);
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
      return this.connect(s.p2p === "accept");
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
  }
  consumed(id: string) {
    if (id === this.id) this.inbound--;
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
    while (this.pending.length && dc.bufferedAmount < this.highWater) {
      try {
        dc.send(this.pending.shift()!);
        if (dc.bufferedAmount >= this.highWater)
          this.fullSince ??= performance.now();
      } catch {
        return this.close(true, true);
      }
      this.hooks.post({ type: "DRAIN", id: this.id });
    }
  }
  private drained(dc: RTCDataChannel) {
    if (dc !== this.dc || dc.bufferedAmount > dc.bufferedAmountLowThreshold)
      return;
    // Change both thresholds only after a full queue drains. Changing the
    // low mark while paused can miss the only crossing that wakes flush().
    if (this.fullSince !== undefined) {
      const elapsed = performance.now() - this.fullSince;
      this.fullSince = undefined;
      if (this.highWater === 262144 && elapsed >= 1000) {
        this.highWater = 49152;
        dc.bufferedAmountLowThreshold = 16384;
      } else if (this.highWater === 49152) {
        this.fastDrains = elapsed < 100 ? this.fastDrains + 1 : 0;
        if (this.fastDrains >= 2) {
          this.fastDrains = 0;
          this.highWater = 262144;
          dc.bufferedAmountLowThreshold = 65536;
        }
      }
    }
    this.flush();
  }
  private connect(offerer: boolean) {
    this.attempts++;
    const config = this.config!;
    const progress: IceProgress = (this.progress = {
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
    });
    this.set("connecting", config.timeout);
    const start = performance.now();
    let gathering = start,
      checking = start,
      first = true;
    try {
      const pc = (this.pc = new RTCPeerConnection({
        iceServers: config.stun.map((urls) => ({ urls })),
        iceCandidatePoolSize: 0,
      }));
      const live = () => this.pc === pc;
      const fail = () => {
        if (live()) this.close(true, true);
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
      const dc = (this.dc = pc.createDataChannel("pianyu/1", {
        ordered: true,
        negotiated: true,
        id: 0,
      }));
      dc.binaryType = "arraybuffer";
      this.highWater = 262144;
      this.fullSince = undefined;
      this.fastDrains = 0;
      dc.bufferedAmountLowThreshold = 65536;
      dc.onbufferedamountlow = () => {
        if (live()) this.drained(dc);
      };
      dc.onerror = dc.onclose = fail;
      pc.ondatachannel = fail;
      dc.onopen = () => {
        if (!live()) return;
        iceReady();
        const max = pc.sctp?.maxMessageSize;
        if (!max || max < 4153) return fail();
        performance.measure("pianyu:dc-open", { start });
        // Keep each complete SCTP user message within 16 KiB (RFC 8831).
        this.send("ready", String(Math.min(16384, max) - 57));
        this.open();
        if (!live()) return;
        this.stats = setInterval(() => {
          void pc
            .getStats()
            .then((report) => {
              if (!live() || this.state !== "direct") return;
              report.forEach((r) => {
                if (
                  r.type === "candidate-pair" &&
                  r.nominated &&
                  r.state === "succeeded" &&
                  typeof r.currentRoundTripTime === "number"
                ) {
                  const ms = Math.round(r.currentRoundTripTime * 1000);
                  this.hooks.update("direct", this.id, ms);
                  performance.clearMeasures("pianyu:rtc");
                  performance.measure("pianyu:rtc", {
                    start,
                    detail: {
                      ms,
                      buffer: dc.bufferedAmount,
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
        if (
          !(e.data instanceof ArrayBuffer) ||
          e.data.byteLength > 32825 ||
          ++this.inbound > 64
        )
          return fail();
        if (first) {
          performance.measure("pianyu:first-packet", { start });
          first = false;
        }
        this.hooks.post({ type: "FRAME", id: this.id, data: e.data });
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
          this.send("ice-end");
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
        this.send("ice", e.candidate.candidate);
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
        this.send(type, sdp);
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
      this.apply = (s) => {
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
    } catch {
      this.close(true, true);
    }
  }
}
