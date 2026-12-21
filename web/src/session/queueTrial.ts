// Sender-only, in-memory observations for the p2p-bench build.
const policies = [
  "default",
  "small",
  "auto",
  "small",
  "auto",
  "default",
  "auto",
  "default",
  "small",
];

export class QueueTrial {
  readonly policy: string;
  private start = performance.now();
  private timer: ReturnType<typeof setInterval>;
  private samples = 0;
  private busy = 0;
  private peak = 0;
  private pending = 0;
  private small = 0;
  private routes = new Set<string>();
  private rtt: number[] = [];
  private pair?: string;
  private changed = false;
  private retransmits?: number;
  private lastRetransmits?: number;
  private done = false;
  private bytes: number;
  private round: number;
  constructor(
    index: number,
    bytes: number,
    pc: RTCPeerConnection,
    dc: RTCDataChannel,
    queued: () => number,
  ) {
    this.bytes = bytes;
    this.round = index + 1;
    this.policy = policies[index % policies.length];
    const stats = () => {
      void pc
        .getStats()
        .then((report) => {
          if (this.done) return;
          report.forEach((s) => {
            if (
              s.type === "sctp-transport" &&
              Number.isSafeInteger(s.retransmittedPacketsSent)
            ) {
              if (this.retransmits === undefined)
                this.retransmits = s.retransmittedPacketsSent;
              else this.lastRetransmits = s.retransmittedPacketsSent;
            }
            if (s.type !== "transport" || !s.selectedCandidatePairId) return;
            const pair = report.get(s.selectedCandidatePairId);
            if (!pair) return;
            this.pair ??= pair.id;
            if (this.pair !== pair.id) this.changed = true;
            const local = report.get(pair.localCandidateId);
            const remote = report.get(pair.remoteCandidateId);
            const family = (a?: string) =>
              a?.includes(":")
                ? "v6"
                : /^\d+(\.\d+){3}$/.test(a ?? "")
                  ? "v4"
                  : "?";
            this.routes.add(
              [
                local?.protocol,
                local?.candidateType,
                family(local?.address),
                remote?.candidateType,
                family(remote?.address),
              ].join("/"),
            );
            if (
              Number.isFinite(pair.currentRoundTripTime) &&
              this.rtt.length < 600
            )
              this.rtt.push(Math.round(pair.currentRoundTripTime * 1000));
          });
        })
        .catch(() => {}); // A missing statistic must not interrupt delivery.
    };
    stats();
    this.timer = setInterval(() => {
      this.samples++;
      if (dc.bufferedAmount) this.busy++;
      if (dc.bufferedAmountLowThreshold === 16384) this.small++;
      this.peak = Math.max(this.peak, dc.bufferedAmount);
      this.pending = Math.max(this.pending, queued());
      if (this.samples % 10 === 0) stats();
    }, 100);
  }
  finish(delivered: boolean) {
    this.done = true;
    clearInterval(this.timer);
    const ms = performance.now() - this.start;
    this.rtt.sort((a, b) => a - b);
    const mid = Math.floor(this.rtt.length / 2);
    const detail = {
      round: this.round,
      policy: this.policy,
      delivered,
      bytes: this.bytes,
      ms: Math.round(ms),
      KiBs: delivered
        ? Math.round((this.bytes * 10000) / 1024 / Math.max(ms, 1)) / 10
        : null,
      samples: this.samples,
      busy: this.busy,
      peak: this.peak,
      pending: this.pending,
      small: this.small,
      routes: [...this.routes],
      changed: this.changed,
      rttMs: this.rtt.length
        ? (this.rtt[mid] + this.rtt[(this.rtt.length - 1) >> 1]) / 2
        : null,
      retransmittedPackets:
        this.lastRetransmits !== undefined &&
        this.retransmits !== undefined &&
        this.lastRetransmits >= this.retransmits
          ? this.lastRetransmits - this.retransmits
          : null,
    };
    performance.measure("pianyu:queue-trial", { start: this.start, detail });
  }
}
