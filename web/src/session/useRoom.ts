import { computed, onUnmounted, ref } from "vue";
import type { Command, Phase, Response, Request, Offer } from "../shared";
import { usePageLifecycle, useWakeLock } from "./lifecycle";
import { MiB } from "./images";
import { defaultLimits } from "../limits";
import workerUrl from "../worker/index.ts?worker&url";

function createWorker() {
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
  const url = policy
    ? (policy.createScriptURL(workerUrl) as string)
    : workerUrl;
  return new Worker(url, { type: "module" });
}

export type Entry = {
  id: string;
  mine: boolean;
  text?: string;
  bytes?: number;
  status?: string;
  offer?: Offer;
  blob?: Blob;
  divider?: string;
};
const reasons = {
  manual: "会话已结束",
  ttl: "房间已到期",
  disconnect: "已超过重连时间",
  limited: "请求已达上限，请稍后再试",
  configuration: "暂时无法获取传输配置，请稍后再试",
  protocol: "安全检查失败",
  gone: "邀请已失效",
  unsupported: "浏览器不支持此加密方式",
  local: "本机已清理",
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
  const notice = ref("");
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
  if (invite && !secret) finish("邀请链接不完整");

  function warn(text: string) {
    if (dead) return;
    notice.value = text;
    clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => (notice.value = ""), 4500);
  }
  function post(command: Command) {
    if (!worker || dead) return "";
    const requestId = String(++seq);
    worker.postMessage({
      ...command,
      sessionId,
      requestId,
      epoch: epoch.value,
    } satisfies Request);
    return requestId;
  }
  function finish(reason = reasons.local, acknowledged = false) {
    if (dead) return;
    if (worker && !acknowledged) {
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
    secret = link.value = safetyCode.value = notice.value = "";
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
    if (deadline && !seconds.value) return finish(reasons.ttl);
    for (const threshold of [300, 60]) {
      if (prior > threshold && seconds.value <= threshold)
        warn(
          (paired ? "会话" : "邀请") +
            "还剩 " +
            Math.ceil(seconds.value / 60) +
            " 分钟",
        );
    }
  }
  function valid() {
    if (deadline && performance.now() >= deadline) tick();
    return active.value && !document.hidden;
  }
  function invalidate() {
    transfer.value = undefined;
    for (const item of entries.value)
      if (item.status === "正在发送" || item.status === "已发送")
        item.status = "状态未知";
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
        return finish(reasons[e.reason], true);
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
              divider: "已恢复加密连接",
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
        break;
      case "TEXT": {
        append({
          id: e.id,
          mine: e.mine,
          text: e.text,
          bytes: bytes(e.text),
          status: e.mine ? "正在发送" : "",
        });
        break;
      }
      case "SENT":
      case "RECEIVED": {
        const item = entries.value.find(
          (t) => t.id === e.id && t.mine && t.text !== undefined,
        );
        if (item && e.type === "RECEIVED") item.status = "已送达";
        else if (item?.status === "正在发送") item.status = "已发送";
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
        warn(e.reason || "传输已取消");
        break;
      case "ATTACHMENT":
        transfer.value = undefined;
        if (used.value + (e.blob?.size ?? 0) > 50 * MiB)
          return warn("附件空间不足");
        append({
          id: e.offer.id,
          mine: e.mine,
          offer: e.offer,
          blob: e.blob,
          status: e.mine ? "已送达" : "已接收",
        });
    }
  }
  function start() {
    if (worker || dead) return;
    phase.value = "connecting";
    try {
      sessionId = crypto.randomUUID();
      worker = createWorker();
      worker.onerror = worker.onmessageerror = () => finish("本页状态已丢失");
      worker.onmessage = receive;
      clock = window.setInterval(tick, 250);
      post(invite ? { type: "JOIN", invite, secret } : { type: "CREATE" });
      secret = "";
    } catch {
      finish("无法启动加密会话，请使用支持 HTTPS 的浏览器");
    }
  }
  function hide() {
    if (!worker) return;
    masked.value = true;
    pending = "hidden";
    clearTimeout(checkingTimer);
    post({ type: "VISIBILITY", hidden: true });
  }
  const resume = usePageLifecycle(
    hide,
    () => {
      if (!worker || (pending && pending !== "hidden")) return;
      tick();
      if (dead) return;
      masked.value = true;
      post({ type: "VISIBILITY", hidden: false });
      pending = post({ type: "CHECK_SESSION" });
      checkingTimer = window.setTimeout(() => finish("本页状态已丢失"), 15000);
    },
    () => finish(),
    () => post({ type: "NETWORK_HINT" }),
  );
  function recheck() {
    if (!worker || dead) return;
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
