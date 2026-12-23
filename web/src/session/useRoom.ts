import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import { i18n } from "../i18n";
import type { MessageKey } from "../messages";
import type { Command, Phase, Response, Request, Offer } from "../shared";
import { directPromptMs } from "../shared";
import { usePageLifecycle, useWakeLock } from "./lifecycle";
import { MiB } from "./images";
import { defaultLimits } from "../limits";
import { Peer } from "./peer";
import { QueueTrial } from "./queueTrial";
import { encode, random, textRecord } from "../worker/wire";
import {
  abandon,
  flushTexts,
  incomingIndex,
  interrupted,
  retryWindow,
  type Delivery,
} from "./delivery";
import type { DirectConfig, DirectState } from "../shared";
import workerUrl from "../worker/index.ts?worker&url";

function trustedWorkerUrl() {
  const trusted = (
    window as Window & {
      trustedTypes?: {
        createPolicy(
          name: string,
          rules: { createScriptURL: () => string },
        ): { createScriptURL(url: string): unknown };
      };
    }
  ).trustedTypes;
  const policy = trusted?.createPolicy("room-worker", {
    createScriptURL: () => workerUrl,
  });
  return policy ? (policy.createScriptURL(workerUrl) as string) : workerUrl;
}
// Reuse the Trusted Types policy if a speculative load fails.
let scriptUrl: string | undefined;

export type Entry = {
  id: string;
  mine: boolean;
  delivery?: Delivery;
  bytes?: number;
  status?: MessageKey | "";
  offer?: Offer;
  blob?: Blob;
  divider?: MessageKey;
} & ({ text: string; order: number } | { text?: undefined; order?: undefined });
export const bytes = (text: string) => new TextEncoder().encode(text).length;

export function useRoom(invite: string, takeSecret: () => string) {
  const phase = ref<Phase | "home" | "join" | "ended">(
    invite ? "join" : "home",
  );
  const ending = ref("");
  const link = ref("");
  const safetyCode = ref("");
  const relayLimits = ref(defaultLimits);
  const config = ref<DirectConfig>();
  const route = ref<DirectState>("relay");
  const directId = ref("");
  const rtt = ref<number>();
  const dual = ref(false);
  const limits = computed(() =>
    route.value === "direct" && config.value
      ? {
          ...relayLimits.value,
          fileMiB: config.value.fileMiB,
          imageMiB: config.value.imageMiB,
          targetKiB: config.value.imageMiB * 1024,
          paused: false,
        }
      : relayLimits.value,
  );
  const epoch = ref(0);
  const masked = ref(false);
  const alert = ref<{ key: MessageKey; params: Record<string, number> }>();
  const notice = computed(() =>
    alert.value ? i18n.global.t(alert.value.key, alert.value.params) : "",
  );
  const seconds = ref(0);
  const grace = ref(0);
  const queuePaused = ref(false);
  const directWait = ref(0);
  const entries = ref<Entry[]>([]);
  const trimmed = ref(false);
  const transfer = ref<{
    offer: Offer;
    mine: boolean;
    pending: boolean;
    running: boolean;
    progress: number;
    direct: boolean;
    speed: number;
  }>();
  const used = computed(() =>
    entries.value.reduce((n, e) => n + (e.blob?.size ?? 0), 0),
  );
  const live = computed(() => !["home", "join", "ended"].includes(phase.value));
  const active = computed(
    () => !masked.value && phase.value === "active" && seconds.value > 0,
  );
  const textRetry = ref(false);
  // A foreground interruption may leave the composer open. After hiding,
  // wait for validation AND an authenticated chat before revealing history.
  const foregroundChat = ref(false);
  const canText = computed(
    () =>
      active.value ||
      (textRetry.value &&
        !queuePaused.value &&
        foregroundChat.value &&
        !masked.value &&
        seconds.value > 0 &&
        (phase.value === "offline" || phase.value === "handshake")),
  );
  const canWake = computed(
    () =>
      !masked.value && ["waiting", "handshake", "active"].includes(phase.value),
  );
  const { enabled, supported, held } = useWakeLock(
    canWake,
    computed(() => !!transfer.value?.running),
    warn,
  );
  let dead = false;
  let worker: Worker | undefined;
  let clickedAt = 0;
  let waitingForWorker = false;
  let firstInvite = true;
  let seq = 0;
  let sessionId = "";
  let pending = "";
  let deadline = 0;
  let limit = 0;
  let queueUntil = Infinity;
  let queueWall = Infinity;
  let requestAfter = 0;
  let checkingTimer = 0;
  let noticeTimer = 0;
  let clock = 0;
  let activeEpoch = 0;
  let textClock = 0;
  let textOrder = false;
  let pendingTexts = false;
  let paired = false;
  let secret = takeSecret();
  let started = 0,
    lastSample = 0,
    lastBytes = 0;
  const peer = new Peer({
    post,
    available: () => valid() && !transfer.value,
    update(state, id, ms, striped) {
      if (state === "requesting") {
        requestAfter = performance.now() + directPromptMs;
        directWait.value = directPromptMs / 1000;
      }
      dual.value = !!striped;
      route.value = state;
      directId.value = state === "direct" ? id : "";
      rtt.value = ms;
    },
    failed(reason) {
      const o = transfer.value?.offer;
      if (!o && reason) return warn(reason);
      warn(
        o &&
          o.size >
            (o.kind === "file"
              ? relayLimits.value.fileMiB
              : relayLimits.value.imageMiB) *
              MiB
          ? "needDirect"
          : "fallback",
      );
    },
  });
  if (invite && !secret) finish("incomplete");

  function warn(key: MessageKey, params: Record<string, number> = {}) {
    if (dead) return;
    alert.value = { key, params };
    clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => (alert.value = undefined), 4500);
  }
  function post(command: Command) {
    if (!worker || !sessionId || dead) return "";
    const requestId = String(++seq);
    worker.postMessage(
      {
        ...command,
        sessionId,
        requestId,
        epoch: epoch.value,
      } satisfies Request,
      command.type === "FRAME" ? [command.data] : [],
    );
    return requestId;
  }
  function finish(reason: MessageKey = "local", acknowledged = false) {
    if (dead) return;
    peer.disable();
    if (worker && sessionId && !acknowledged) {
      const target = worker;
      const timer = window.setTimeout(() => target.terminate(), 500);
      target.onmessage = ({ data }: MessageEvent<Response>) => {
        if (data.type === "ENDED") {
          clearTimeout(timer);
          target.terminate();
        }
      };
      post({ type: "DESTROY" });
    } else worker?.terminate();
    dead = true;
    worker = undefined;
    clearInterval(clock);
    clearTimeout(checkingTimer);
    clearTimeout(noticeTimer);
    masked.value = true;
    ending.value = reason;
    phase.value = "ended";
    secret = link.value = safetyCode.value = "";
    alert.value = undefined;
    transfer.value = undefined;
    entries.value = [];
    pendingTexts = false;
    masked.value = false;
    history.replaceState(null, "", "/");
  }
  function tick() {
    const now = performance.now();
    directWait.value = Math.max(0, Math.ceil((requestAfter - now) / 1000));
    if (now >= queueUntil || Date.now() >= queueWall) queuePaused.value = true;
    const prior = seconds.value;
    seconds.value = Math.max(0, Math.ceil((deadline - now) / 1000));
    grace.value = Math.max(0, Math.ceil((limit - now) / 1000));
    if (deadline && !seconds.value) return finish("ttl");
    if (pendingTexts) drain(now);
    for (const threshold of [300, 60]) {
      if (prior > threshold && seconds.value <= threshold)
        warn(paired ? "chatMinutes" : "inviteMinutes", {
          count: Math.ceil(seconds.value / 60),
        });
    }
  }
  function valid() {
    if (deadline && performance.now() >= deadline) tick();
    return active.value && !document.hidden;
  }
  function drain(now: number) {
    pendingTexts = flushTexts(
      entries.value,
      now,
      Date.now(),
      active.value && !document.hidden,
      post,
    );
  }
  function sendText(text: string) {
    const now = performance.now();
    if (now >= queueUntil || Date.now() >= queueWall) tick();
    if (dead || document.hidden || !canText.value || now >= deadline)
      return false;
    const id = encode(random(16));
    if (!textRecord(text, id, textOrder ? textClock + 1 : undefined)) {
      warn("tooLong");
      return false;
    }
    append({
      id,
      order: ++textClock,
      mine: true,
      text,
      bytes: bytes(text),
      status: "queued",
      delivery: {
        until: Date.now() + retryWindow,
        deadline: now + retryWindow,
        attempted: false,
      },
    });
    drain(now);
    return true;
  }
  function invalidate() {
    peer.disable();
    config.value = undefined;
    transfer.value = undefined;
    for (const item of entries.value) interrupted(item, textRetry.value);
  }
  function append(entry: Entry, index = entries.value.length) {
    // Keep retained files accessible for release. Bound small files as well as bytes.
    entries.value.splice(index, 0, entry);
    let total = entries.value.reduce((n, item) => n + (item.bytes ?? 0), 0);
    while (entries.value.length > 500 || total > 2 * MiB) {
      const i = entries.value.findIndex(
        (item, index) => index < entries.value.length - 1 && !item.blob,
      );
      total -= entries.value.splice(Math.max(i, 0), 1)[0]?.bytes ?? 0;
      trimmed.value = true;
    }
  }
  function receive({ data: e }: MessageEvent<Response>) {
    if (dead || e.sessionId !== sessionId || e.epoch < epoch.value) return;
    if (e.epoch > epoch.value) {
      invalidate();
      link.value = "";
      phase.value = "handshake";
      epoch.value = e.epoch;
    }
    switch (e.type) {
      case "CAPABILITY":
        if (typeof RTCPeerConnection === "function") {
          config.value = e.config;
          peer.enable(e.config, e.host);
        }
        return;
      case "SIGNAL":
        return peer.signal(e.signal);
      case "FRAME":
        return peer.frame(e.id, e.data);
      case "CONSUMED":
        return peer.consumed(e.id);
      case "ENDED":
        if (e.reason === "gone" && paired) return finish("resumeGone", true);
        return finish(e.reason, true);
      case "ERROR":
        return warn(e.message);
      case "CHECKING":
        masked.value = true;
        break;
      case "REVALIDATED":
        if (document.hidden || (pending && e.requestId !== pending)) return;
        tick();
        clearTimeout(checkingTimer);
        pending = "";
        masked.value = false;
        if (active.value) foregroundChat.value = true;
        break;
      case "STATUS": {
        const now = performance.now();
        if (textRetry.value && !e.textRetry) {
          for (const item of entries.value) interrupted(item, false);
        }
        textRetry.value = e.textRetry;
        textOrder = e.textOrder;
        if (waitingForWorker) {
          waitingForWorker = false;
          performance.measure("pianyu:worker-response", { start: clickedAt });
        }
        if (!paired && (e.epoch > 0 || e.phase === "handshake")) {
          paired = true;
          deadline = 0;
          link.value = "";
        }
        if (e.remainingMs > 0)
          deadline = Math.min(deadline || Infinity, now + e.remainingMs);
        limit =
          e.phase === "offline" && e.graceMs
            ? Math.min(deadline || Infinity, now + e.graceMs)
            : 0;
        if (e.phase === "offline") {
          // Only the relay knows exactly when the seat expired. Stop accepting
          // new texts locally, but keep trying until a definitive reply or TTL.
          if (activeEpoch) {
            const remaining = e.graceMs ?? 300_000;
            queueUntil = Math.min(queueUntil, now + remaining);
            queueWall = Math.min(queueWall, Date.now() + remaining);
          }
          invalidate();
          clearTimeout(checkingTimer);
        }
        if (e.phase === "active") {
          queueUntil = queueWall = Infinity;
          queuePaused.value = false;
        }
        if (e.phase === "active" && activeEpoch !== e.epoch) {
          if (activeEpoch) {
            const queued = entries.value.findIndex(
              (item) => item.delivery && !item.delivery.attempted,
            );
            append(
              {
                id: "epoch-" + e.epoch,
                mine: false,
                divider: "restored",
              },
              queued < 0 ? entries.value.length : queued,
            );
          }
          activeEpoch = e.epoch;
        }
        phase.value = e.phase;
        tick();
        if (active.value) foregroundChat.value = true;
        break;
      }
      case "LIMITS":
        relayLimits.value = e.limits;
        break;
      case "SAFETY_CODE":
        safetyCode.value = e.code;
        break;
      case "INVITE":
        if (!paired) link.value = e.url;
        if (!paired && firstInvite) {
          firstInvite = false;
          const received = performance.now();
          void nextTick(() => {
            performance.measure("pianyu:invite-dom", { start: received });
            performance.measure("pianyu:create-total", { start: clickedAt });
          });
        }
        break;
      case "TEXT": {
        const order = e.order ?? textClock + 1;
        textClock = Math.max(textClock, order);
        append(
          {
            id: e.id,
            mine: false,
            text: e.text,
            order,
            bytes: bytes(e.text),
          },
          incomingIndex(entries.value, order, !invite),
        );
        break;
      }
      case "SENT":
      case "UNSENT":
      case "RECEIVED": {
        const item = entries.value.find(
          (t) => t.id === e.id && t.mine && t.text !== undefined,
        );
        if (!item) break;
        if (e.type === "RECEIVED") {
          item.status = "delivered";
          item.delivery = undefined;
        } else if (e.type === "UNSENT" && item.delivery) abandon(item);
        else if (item.status === "sending") item.status = "sent";
        break;
      }
      case "OFFER":
        started = lastSample = lastBytes = 0;
        transfer.value = {
          direct: !!e.direct,
          speed: 0,
          offer: e.offer,
          mine: e.mine,
          pending: !e.mine,
          running: false,
          progress: 0,
        };
        break;
      case "TRANSFER_STARTED":
        if (transfer.value?.offer.id === e.id) {
          transfer.value.running = true;
          started = lastSample = performance.now();
          lastBytes = 0;
          if (
            import.meta.env.MODE === "p2p-bench" &&
            transfer.value.direct &&
            transfer.value.mine
          )
            peer.startTrial(QueueTrial, transfer.value.offer.size);
        }
        break;
      case "PROGRESS":
        if (transfer.value?.offer.id === e.id) {
          const now = performance.now();
          if (!started) {
            started = lastSample = now;
            lastBytes = e.bytes;
          }
          if (now - lastSample >= 300) {
            transfer.value.speed =
              ((e.bytes - lastBytes) * 1000) / (now - lastSample);
            performance.clearMeasures("pianyu:throughput");
            performance.measure("pianyu:throughput", {
              start: lastSample,
              detail: { bytesPerSecond: transfer.value.speed },
            });
            lastSample = now;
            lastBytes = e.bytes;
          }
          transfer.value.progress = e.bytes;
        }
        break;
      case "CANCELLED":
        if (transfer.value?.offer.id !== e.id) return;
        if (import.meta.env.MODE === "p2p-bench") peer.endTrial(false);
        if (transfer.value?.direct && e.reason === "interrupted") {
          const o = transfer.value.offer;
          transfer.value = undefined;
          return warn(
            o.size >
              (o.kind === "file"
                ? relayLimits.value.fileMiB
                : relayLimits.value.imageMiB) *
                MiB
              ? "needDirect"
              : "fallback",
          );
        }
        transfer.value = undefined;
        warn(e.reason || "cancelled");
        break;
      case "ATTACHMENT":
        if (import.meta.env.MODE === "p2p-bench") peer.endTrial(true);
        if (started)
          performance.measure(
            e.direct ? "pianyu:direct-file" : "pianyu:relay-file",
            {
              start: started,
              detail: {
                bytes: e.offer.size,
                bps:
                  (e.offer.size * 1000) /
                  Math.max(1, performance.now() - started),
                retained: used.value,
              },
            },
          );
        transfer.value = undefined;
        if (e.blob && used.value + e.blob.size > (e.direct ? 100 : 50) * MiB)
          return warn("noSpace");
        append({
          id: e.offer.id,
          mine: e.mine,
          offer: e.offer,
          blob: e.blob,
          status: e.mine ? "delivered" : "received",
        });
    }
  }
  function ensureWorker() {
    if (worker) return;
    const target = new Worker((scriptUrl ??= trustedWorkerUrl()), {
      type: "module",
    });
    worker = target;
    target.onerror = target.onmessageerror = () => {
      if (target !== worker) return;
      if (sessionId) return finish("lost");
      target.terminate();
      worker = undefined;
    };
    target.onmessage = receive;
  }
  onMounted(() => {
    if (dead || document.hidden) return;
    try {
      ensureWorker();
    } catch {
      // A failed preload must not end an unstarted session. Retry on click.
    }
  });
  function start() {
    if (sessionId || dead) return;
    clickedAt = performance.now();
    waitingForWorker = true;
    phase.value = "connecting";
    try {
      sessionId = crypto.randomUUID();
      ensureWorker();
      clock = window.setInterval(tick, 250);
      post(invite ? { type: "JOIN", invite, secret } : { type: "CREATE" });
      secret = "";
    } catch {
      finish("startFailed");
    }
  }
  function hide() {
    if (!sessionId || dead) return;
    peer.close();
    foregroundChat.value = false;
    masked.value = true;
    pending = "hidden";
    clearTimeout(checkingTimer);
    post({ type: "VISIBILITY", hidden: true });
  }
  const resume = usePageLifecycle(
    hide,
    () => {
      if (!sessionId || dead || (pending && pending !== "hidden")) return;
      tick();
      if (dead) return;
      masked.value = true;
      post({ type: "VISIBILITY", hidden: false });
      pending = post({ type: "CHECK_SESSION" });
      checkingTimer = window.setTimeout(() => finish("lost"), 15000);
    },
    () => finish(),
    () => {
      peer.close(true, true);
      post({ type: "NETWORK_HINT" });
    },
  );
  function recheck() {
    if (!sessionId || dead) return;
    masked.value = true;
    resume();
  }
  onUnmounted(() => finish());
  return {
    peer,
    directWait,
    queuePaused,
    route,
    directId,
    rtt,
    dual,
    config,
    phase,
    ending,
    link,
    safetyCode,
    limits,
    epoch,
    masked,
    notice,
    seconds,
    grace,
    entries,
    trimmed,
    transfer,
    used,
    live,
    active,
    canText,
    sendText,
    enabled,
    supported,
    held,
    warn,
    post,
    finish,
    valid,
    start,
    recheck,
  };
}
