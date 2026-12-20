import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import { i18n } from "../i18n";
import type { MessageKey } from "../messages";
import type { Command, Phase, Response, Request, Offer } from "../shared";
import { usePageLifecycle, useWakeLock } from "./lifecycle";
import { MiB } from "./images";
import { defaultLimits } from "../limits";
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
  text?: string;
  bytes?: number;
  status?: MessageKey | "";
  offer?: Offer;
  blob?: Blob;
  divider?: MessageKey;
};
export const bytes = (text: string) => new TextEncoder().encode(text).length;

export function useRoom(invite: string, takeSecret: () => string) {
  const phase = ref<Phase | "home" | "join" | "ended">(
    invite ? "join" : "home",
  );
  const ending = ref("");
  const link = ref("");
  const safetyCode = ref("");
  const limits = ref(defaultLimits);
  const epoch = ref(0);
  const masked = ref(false);
  const alert = ref<{ key: MessageKey; params: Record<string, number> }>();
  const notice = computed(() =>
    alert.value ? i18n.global.t(alert.value.key, alert.value.params) : "",
  );
  const seconds = ref(0);
  const grace = ref(0);
  const entries = ref<Entry[]>([]);
  const trimmed = ref(false);
  const transfer = ref<{
    offer: Offer;
    mine: boolean;
    pending: boolean;
    progress: number;
  }>();
  const used = computed(() =>
    entries.value.reduce((n, e) => n + (e.blob?.size ?? 0), 0),
  );
  const live = computed(() => !["home", "join", "ended"].includes(phase.value));
  const active = computed(
    () => !masked.value && phase.value === "active" && seconds.value > 0,
  );
  const canWake = computed(
    () =>
      !masked.value && ["waiting", "handshake", "active"].includes(phase.value),
  );
  const { enabled, supported } = useWakeLock(canWake, warn);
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
  let checkingTimer = 0;
  let noticeTimer = 0;
  let clock = 0;
  let activeEpoch = 0;
  let paired = false;
  let secret = takeSecret();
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
    worker.postMessage({
      ...command,
      sessionId,
      requestId,
      epoch: epoch.value,
    } satisfies Request);
    return requestId;
  }
  function finish(reason: MessageKey = "local", acknowledged = false) {
    if (dead) return;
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
    masked.value = false;
    history.replaceState(null, "", "/");
  }
  function tick() {
    const now = performance.now();
    const prior = seconds.value;
    seconds.value = Math.max(0, Math.ceil((deadline - now) / 1000));
    grace.value = Math.max(0, Math.ceil((limit - now) / 1000));
    if (deadline && !seconds.value) return finish("ttl");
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
  function invalidate() {
    transfer.value = undefined;
    for (const item of entries.value)
      if (item.status === "sending" || item.status === "sent")
        item.status = "unknown";
  }
  function append(entry: Entry) {
    // Keep retained files accessible for release. Bound small files as well as bytes.
    entries.value.push(entry);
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
      case "ENDED":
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
        break;
      case "STATUS": {
        const now = performance.now();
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
        limit = e.graceMs ? Math.min(deadline || Infinity, now + e.graceMs) : 0;
        if (e.phase === "offline") {
          invalidate();
          clearTimeout(checkingTimer);
        }
        if (e.phase === "active" && activeEpoch !== e.epoch) {
          if (activeEpoch)
            append({
              id: "epoch-" + e.epoch,
              mine: false,
              divider: "restored",
            });
          activeEpoch = e.epoch;
        }
        phase.value = e.phase;
        tick();
        break;
      }
      case "LIMITS":
        limits.value = e.limits;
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
        append({
          id: e.id,
          mine: e.mine,
          text: e.text,
          bytes: bytes(e.text),
          status: e.mine ? "sending" : "",
        });
        break;
      }
      case "SENT":
      case "RECEIVED": {
        const item = entries.value.find(
          (t) => t.id === e.id && t.mine && t.text !== undefined,
        );
        if (item && e.type === "RECEIVED") item.status = "delivered";
        else if (item?.status === "sending") item.status = "sent";
        break;
      }
      case "OFFER":
        transfer.value = {
          offer: e.offer,
          mine: e.mine,
          pending: !e.mine,
          progress: 0,
        };
        break;
      case "PROGRESS":
        if (transfer.value?.offer.id === e.id)
          transfer.value.progress = e.bytes;
        break;
      case "CANCELLED":
        if (transfer.value?.offer.id === e.id) transfer.value = undefined;
        warn(e.reason || "cancelled");
        break;
      case "ATTACHMENT":
        transfer.value = undefined;
        if (used.value + (e.blob?.size ?? 0) > 50 * MiB) return warn("noSpace");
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
    () => post({ type: "NETWORK_HINT" }),
  );
  function recheck() {
    if (!sessionId || dead) return;
    masked.value = true;
    resume();
  }
  onUnmounted(() => finish());
  return {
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
    enabled,
    supported,
    warn,
    post,
    finish,
    valid,
    start,
    recheck,
  };
}
