import type { Request, RoomEvent, Phase } from "../shared";
import { directPromptMs } from "../shared.ts";
import { init, Protocol } from "./protocol";
import {
  check,
  decode,
  encode,
  fields,
  parse,
  proof,
  random,
  read,
  record,
  textRecord,
  utf8,
  verifier,
} from "./wire.ts";
import { Transfer } from "./transfer";
import { parseLimits, stunUrls } from "../limits.ts";
import type { Signal, DirectConfig } from "../shared";
import { Direct } from "./direct";

let capability: DirectConfig | undefined;
let allowed = false;
let direct: Direct | undefined;
let requested = "";
let offered = "";
let requestUntil = 0,
  offerUntil = 0,
  promptAfter = 0;
let rejectAfter = 0;
function release() {
  requested = offered = "";
  direct?.close();
  direct = undefined;
}
function stop(id: string) {
  if (!id) return;
  const signal = { id, p2p: "stop", value: "" };
  emit({ type: "SIGNAL", signal });
  release();
  if (phase === "active" && !ended) sendSignal(signal);
}
function sendSignal(s: Signal) {
  const data = record(12, s);
  try {
    return send(data);
  } finally {
    data.fill(0);
  }
}
function signal(s: Signal, out: boolean) {
  if (!allowed || !capability) return;
  fields(s, "id p2p value");
  decode(s.id, 16);
  const { id, p2p, value } = s;
  check(
    typeof value === "string" &&
      value.length <= 16384 &&
      typeof p2p === "string",
  );
  if (p2p === "stop") {
    if (!out && id !== offered && id !== requested && id !== direct?.id) return;
    check(value === "");
    if (offered === id) offered = "";
    if (!out) emit({ type: "SIGNAL", signal: s });
    if (id === direct?.id || id === requested) release();
    if (!out) return;
  } else if (hidden || (checking && !direct)) return;
  else if (p2p === "request") {
    check(value === "");
    if (direct || transfer.busy) {
      if (out) emit({ type: "SIGNAL", signal: { p2p: "stop", id, value: "" } });
      return;
    }
    if (out) {
      if (requested) return;
      requested = id;
      requestUntil = now() + directPromptMs;
      if (role === "A") offered = "";
    } else {
      if (requested && role === "A") return;
      if (offered && now() < offerUntil) return;
      if (!requested && now() < promptAfter) {
        if (now() >= rejectAfter) {
          rejectAfter = now() + 5000;
          sendSignal({ p2p: "stop", id, value: "" });
        }
        return;
      }
      if (role === "B") requested = "";
      offered = id;
      offerUntil = now() + directPromptMs;
      promptAfter = offerUntil;
    }
  } else if (p2p === "accept") {
    if (direct || (out ? offered !== id : requested !== id)) return;
    if (transfer.busy || now() >= (out ? offerUntil : requestUntil))
      return stop(id);
    const seed = out ? random(32) : decode(value);
    try {
      s = { id, p2p, value: out ? encode(seed) : "" };
      direct = new Direct(id, seed, role, capability, emit, () => stop(id));
      requested = offered = "";
    } finally {
      seed.fill(0);
    }
  } else if (p2p === "flow") {
    if (!out && direct && direct.id === id && !direct.ready && value === "ack4")
      direct.transfer.batchAcks = true;
    return;
  } else if (
    id !== direct?.id ||
    ![
      "offer",
      "answer",
      "ice",
      "ice-end",
      "ready",
      "stripe",
      "lane-offer",
      "lane-answer",
      "lane-ice",
      "lane-ice-end",
      "lane-ready",
      "lane-drop",
    ].includes(p2p)
  )
    return;
  if (p2p === "ready") {
    // Advertise on the authenticated ordered control channel. Older
    // clients ignore this extension and never advertise it in return.
    if (out && !sendSignal({ id, p2p: "flow", value: "ack4" })) return;
    direct?.negotiate(out, value);
  }
  if (out) {
    if (sendSignal(s) && p2p === "accept")
      emit({ type: "SIGNAL", signal: { id, p2p: "granted", value: "" } });
  } else emit({ type: "SIGNAL", signal: s });
}

type Reason = Extract<RoomEvent, { type: "ENDED" }>["reason"];
type Control = Record<string, unknown>;
const now = () => performance.now();
const probeTimeout = 5000;
// Local User Timing entries only. Names never contain session data.
function measure(stage: string, start: number) {
  performance.measure("pianyu:" + stage, { start });
}
let timer: ReturnType<typeof setInterval> | undefined;
let openedAt = 0;
let handshakeAt = 0;
const abort = new AbortController();
let sessionId = "",
  requestId = "",
  epoch = 0,
  roomId = "",
  invite = "",
  ticket = "",
  token = "";
let role: "A" | "B" = "A",
  phase: Phase = "connecting";
let secret: Uint8Array,
  rs: Uint8Array | undefined,
  pending: Uint8Array | undefined;
let socket: WebSocket | undefined, protocol: Protocol | undefined;
let early: { ws: WebSocket; start: number; opened?: number } | undefined;
let pendingCode: string | undefined;
let ended = false,
  hidden = false,
  bound = false;
let expiresAt = 0,
  deadline = Infinity,
  stageEnd = Infinity,
  retries = 0,
  busyEnd = 0;
let retryAt = Infinity,
  connectEnd = Infinity,
  lastSeen = 0,
  started = 0,
  probe = "",
  probeEnd = Infinity,
  checking = "";
let buffer: RoomEvent[] = [];
const receipts = new Set<string>();
// Keep IDs across epochs. The sender cannot retry anything older than
// its 500-entry conversation, and every retry uses the original ID.
const received = new Set<string>();
let textRetry = false;
let textOrder = false;
const transfer = new Transfer(
  send,
  emit,
  () =>
    !ended &&
    !hidden &&
    !checking &&
    phase === "active" &&
    now() < deadline &&
    !!socket &&
    socket.bufferedAmount < 262144 &&
    now() >= nextBlock,
);
let nextBlock = 0;
let liveLimits = false;

function post(event: RoomEvent, id = requestId) {
  self.postMessage(
    { ...event, sessionId, requestId: id, epoch },
    { transfer: event.type === "FRAME" ? [event.data] : [] },
  );
}
function emit(event: RoomEvent) {
  if (ended) return;
  if (
    (hidden || checking) &&
    [
      "TEXT",
      "RECEIVED",
      "OFFER",
      "ATTACHMENT",
      "INVITE",
      "PROGRESS",
      "TRANSFER_STARTED",
      "CANCELLED",
    ].includes(event.type)
  ) {
    if (buffer.length >= 2048) return end("protocol");
    buffer.push(event);
  } else post(event);
}
function unlock() {
  if (hidden || ended) return;
  if (checking) post({ type: "REVALIDATED" }, checking);
  checking = "";
  for (const e of buffer) post(e);
  buffer = [];
}
function status(value: Phase, until = Infinity) {
  phase = value;
  stageEnd = until;
  emit({
    type: "STATUS",
    phase,
    textRetry,
    textOrder,
    remainingMs: Number.isFinite(deadline) ? Math.max(0, deadline - now()) : 0,
    graceMs: Number.isFinite(until)
      ? Math.max(0, Math.min(until, deadline) - now())
      : undefined,
  });
}
function reset() {
  allowed = false;
  release();
  transfer.clear();
  protocol?.free();
  protocol = undefined;
  pending?.fill(0);
  pending = undefined;
  pendingCode = undefined;
  receipts.clear();
  buffer = buffer.filter(
    (e) =>
      e.type === "TEXT" || e.type === "RECEIVED" || e.type === "ATTACHMENT",
  );
}
function detach() {
  early?.ws.close();
  early = undefined;
  const old = socket;
  socket = undefined;
  bound = false;
  probe = "";
  connectEnd = probeEnd = Infinity;
  old?.close();
}
function end(reason: Reason) {
  if (ended) return;
  ended = true;
  abort.abort();
  clearInterval(timer);
  if (bound && socket?.readyState === 1) {
    try {
      socket.send('{"type":"DESTROY"}');
    } catch {
      /* best effort */
    }
  }
  detach();
  reset();
  secret?.fill(0);
  rs?.fill(0);
  token = invite = ticket = "";
  received.clear();
  buffer = [];
  post({ type: "ENDED", reason });
}
function alive() {
  if (!ended && now() >= deadline) end("ttl");
  // A browser may deliver a queued socket event before the next timer tick.
  if (!ended && now() >= stageEnd && phase === "handshake") end("protocol");
  return !ended;
}
function retry(minimum = 0) {
  detach();
  reset();
  if (!alive()) return;
  if (!token) return end("disconnect");
  const base = retries === 0 ? 0 : Math.min(8000, 500 * 2 ** (retries - 1));
  retries++;
  retryAt = now() + Math.max(minimum, base * (0.8 + random(1)[0] / 1275));
  status("offline");
}
function write(frame: Uint8Array) {
  if (!alive()) return false;
  check(
    socket?.readyState === 1 &&
      bound &&
      frame.length <= 49152 &&
      socket.bufferedAmount < 524288,
  );
  socket.send(frame.slice());
  return true;
}
function send(data: Uint8Array) {
  if (!alive()) return false;
  check(protocol && phase === "active");
  const bulk = data[0] === 13;
  try {
    const frame = protocol.seal(data);
    // Charge the actual size, including any hybrid ratchet header.
    if (bulk) nextBlock = now() + (frame.length * 8) / transfer.limits.bulkKbps;
    return write(frame);
  } catch {
    retry();
    return false;
  }
}
function incoming(frame: Uint8Array) {
  check(protocol && bound && frame.length <= 49152);
  const result = protocol.receive(frame);
  for (const out of result.frames) write(out);
  if (result.rs) {
    check(phase === "handshake" && !pending);
    pending = result.rs;
    pendingCode = result.code;
    write(protocol.ready());
  }
  if (result.ready) {
    check(phase === "handshake" && pending);
    // Commit only after authenticated READY. Never fall back to the link once paired.
    const first = !rs;
    rs?.fill(0);
    rs = pending;
    pending = undefined;
    secret.fill(0);
    if (first) measure("handshake", handshakeAt);
    status("active");
    if (first && pendingCode) emit({ type: "SAFETY_CODE", code: pendingCode });
    pendingCode = undefined;
  }
  const data = result.message;
  if (!data) return;
  check(phase === "active");
  if (data[0] === 3 || data[0] === 4) {
    const obj = read(data);
    const id = obj.id as string;
    decode(id, 16);
    if (data[0] === 3) {
      fields(obj, textOrder ? "id text order" : "id text");
      const order = obj.order;
      // parse() already restricts numeric fields to non-negative safe integers.
      check(
        !textOrder ||
          (typeof order === "number" && order > 0 && order <= 0xffffffff),
      );
      check(
        typeof obj.text === "string" &&
          obj.text.trim() &&
          utf8.encode(obj.text).length <= 8192,
      );
      if (!received.has(id)) {
        if (received.size >= 500)
          received.delete(received.values().next().value!);
        received.add(id);
        emit({
          type: "TEXT",
          id,
          text: obj.text,
          order: typeof order === "number" ? order : undefined,
        });
      }
      // The original acknowledgement may have been lost on the previous link.
      send(record(4, { id }));
    } else {
      fields(obj, "id");
      check(receipts.delete(id));
      emit({ type: "RECEIVED", id });
    }
  } else if (data[0] === 12 && allowed) {
    try {
      const obj = read(data);
      if ("p2p" in obj) signal(obj as Signal, false);
      else transfer.receive(data);
    } catch {
      stop(direct?.id || requested || offered);
    } finally {
      data.fill(0);
    }
  } else if (data[0] === 10 && (direct || requested)) {
    const { id } = read(data);
    decode(id, 16);
    send(record(12, { id }));
  } else transfer.receive(data);
}
function sync(c: Control, rtt: number) {
  check(
    typeof c.serverNow === "number" &&
      typeof c.expiresAt === "number" &&
      c.expiresAt > c.serverNow &&
      c.expiresAt - c.serverNow <= 1800000,
  );
  const next = now() + c.expiresAt - c.serverNow - Math.max(1, rtt);
  if (expiresAt) check(c.expiresAt === expiresAt);
  expiresAt = c.expiresAt;
  deadline = Math.min(deadline, next);
  check(alive());
}
function control(raw: string) {
  check(utf8.encode(raw).length <= 4096);
  const c = parse(raw);
  if (c.type === "ERROR") {
    fields(c, "type code retryAfterMs");
    if (c.code === "GONE") return end("gone");
    if (c.code === "LIMIT" && token)
      return retry(Number(c.retryAfterMs ?? 5000));
    if (c.code === "BUSY") {
      if (token) return retry();
      check(role === "B");
      detach();
      busyEnd ||= now() + 60000;
      status("busy", busyEnd);
      retryAt = now() + 5000;
      unlock();
      return;
    }
    return end(c.code === "LIMIT" ? "limited" : "protocol");
  }
  if (c.type === "ENDED") {
    fields(c, "type reason");
    check(
      ["manual", "ttl", "disconnect", "protocol"].includes(String(c.reason)),
    );
    return end(c.reason as Reason);
  }
  if (c.type === "PING") {
    fields(
      c,
      liveLimits ? "type probeId bulkKbps targetKiB paused" : "type probeId",
    );
    decode(c.probeId, 16);
    if (liveLimits && c.paused !== undefined) {
      transfer.limits = parseLimits({ ...transfer.limits, ...c });
      emit({ type: "LIMITS", limits: transfer.limits });
    }
    socket!.send(JSON.stringify({ type: "PONG", probeId: c.probeId }));
    return;
  }
  fields(
    c,
    "type role state peerOnline roomId serverNow expiresAt epoch probeId graceEndsAt resumeToken direct textRetry textOrder",
  );
  decode(c.roomId, 16);
  check(!roomId || c.roomId === roomId);
  check(
    typeof c.epoch === "number" &&
      c.state === (c.epoch ? "ACTIVE" : "WAITING") &&
      typeof c.peerOnline === "boolean",
  );
  if (c.type === "PONG") {
    if (!probe || probe !== c.probeId) return;
    check(
      bound &&
        epoch === c.epoch &&
        c.peerOnline === (epoch > 0 && phase !== "offline"),
    );
    sync(c, now() - (probeEnd - probeTimeout));
    probe = "";
    probeEnd = Infinity;
    unlock();
    return;
  }
  if (c.type === "PEER_OFFLINE") {
    check(
      bound &&
        c.epoch === epoch &&
        !c.peerOnline &&
        typeof c.graceEndsAt === "number",
    );
    sync(c, 1);
    reset();
    status("offline", now() + c.graceEndsAt - Number(c.serverNow));
    return;
  }
  check(c.role === role);
  if (c.type === "PAIRED") {
    check(
      c.epoch > epoch &&
        c.peerOnline &&
        (bound || (!token && role === "B" && c.epoch === 1)),
    );
    if (!epoch) {
      deadline = Infinity;
      expiresAt = 0;
    }
  } else if (c.type === "BOUND")
    check(!bound && !token && role === "A" && c.epoch === 0);
  else check(c.type === "RESUMED" && !bound && token && c.epoch >= epoch);
  roomId = c.roomId as string;
  sync(c, bound ? 1 : now() - started);
  if (!bound) {
    decode(c.resumeToken);
    if (!token) measure(role === "A" ? "bind" : "join", openedAt);
    token = c.resumeToken as string;
    ticket = "";
    bound = true;
    connectEnd = Infinity;
    retries = 0;
  }
  if (c.type === "PAIRED") {
    reset();
    invite = "";
    epoch = c.epoch;
    textRetry = c.textRetry === true;
    textOrder = textRetry && c.textOrder === true;
    if (capability && c.direct === true) {
      allowed = true;
      emit({ type: "CAPABILITY", config: capability, host: role === "A" });
    }
    handshakeAt = now();
    status("handshake", now() + 10000);
    protocol = new Protocol(
      role,
      decode(roomId, 16),
      epoch,
      expiresAt,
      rs ?? secret,
    );
    for (const frame of protocol.start()) write(frame);
  } else if (!c.epoch) {
    status("waiting");
    emit({
      type: "INVITE",
      url: location.origin + "/r/" + invite + "#secret=" + encode(secret),
    });
  } else {
    status(
      "offline",
      typeof c.graceEndsAt === "number"
        ? now() + c.graceEndsAt - Number(c.serverNow)
        : Infinity,
    );
  }
  if (!probe) unlock();
}
function openSocket() {
  const url = new URL("/v1/ws", location.origin);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(
    url,
    capability
      ? [
          "room-p2p-v4",
          "room-limits-v3",
          "room-p2p-v3",
          "room-limits-v2",
          "room-p2p-v2",
          "room-limits-v1",
        ]
      : liveLimits
        ? ["room-limits-v3", "room-limits-v2", "room-limits-v1"]
        : [],
  );
  ws.binaryType = "arraybuffer";
  return ws;
}

// No session frames are exchanged until the relay issues a validated ticket.
function openWhileCreating() {
  const start = now();
  const ws = openSocket();
  early = { ws, start };
  ws.onopen = () => {
    if (early?.ws === ws) early.opened = now();
  };
}

function connect() {
  if (!alive() || socket) return;
  retryAt = Infinity;
  started = lastSeen = now();
  connectEnd = started + 10000;
  // The relay only waits five seconds for the first frame. Keep a margin
  // for delivery, and fall back without ever repeating POST /rooms.
  const candidate = early;
  early = undefined;
  const reuse =
    candidate &&
    started - candidate.start < 4000 &&
    candidate.ws.readyState <= WebSocket.OPEN;
  if (!reuse) candidate?.ws.close();
  const ws = (socket = reuse ? candidate.ws : openSocket());
  const bind = () => {
    if (ws !== socket || !alive()) return;
    openedAt = now();
    if (!token) {
      const open = reuse ? (candidate.opened ?? openedAt) : openedAt;
      performance.measure("pianyu:ws-open", {
        start: reuse ? candidate.start : started,
        end: open,
      });
      measure("ws-wait", started);
    }
    ws.send(
      JSON.stringify(
        token
          ? { type: "RESUME", roomId, resumeToken: token }
          : role === "A"
            ? { type: "BIND", creatorTicket: ticket }
            : { type: "JOIN", invite, joinProof: encode(proof(secret)) },
      ),
    );
  };
  ws.onopen = bind;
  ws.onclose = () => {
    if (ws === socket) retry();
  };
  ws.onmessage = (e) => {
    if (ws !== socket || !alive()) return;
    if (now() >= connectEnd || now() >= probeEnd) return retry();
    lastSeen = now();
    try {
      if (typeof e.data === "string") control(e.data);
      else incoming(new Uint8Array(e.data));
    } catch {
      end("protocol");
    }
  };
  if (reuse && candidate.opened !== undefined) bind();
}
async function loadWasm() {
  const start = now();
  check(
    isSecureContext &&
      typeof WebAssembly === "object" &&
      typeof crypto.getRandomValues === "function",
  );
  await init();
  measure("wasm-init", start);
}
// Keep the in-flight promise. A failed speculative fetch is retried on click.
let ready: Promise<void> | undefined = loadWasm();
void ready.catch(() => {
  ready = undefined;
});

async function fetchLimits() {
  const start = now();
  const response = await fetch("/v1/limits", {
    signal: AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]),
    cache: "no-store",
    credentials: "omit",
  });
  check(response.ok);
  const config = parse(await response.text());
  const limits = parseLimits(config);
  const { p2pFile: f, p2pImage: i, p2pTimeout: t, stun } = config;
  if (
    typeof f === "number" &&
    f >= 1 &&
    f <= 100 &&
    typeof i === "number" &&
    i >= 1 &&
    i <= 15 &&
    typeof t === "number" &&
    t >= 3000 &&
    t <= 30000
  )
    capability = {
      fileMiB: f,
      imageMiB: i,
      timeout: t,
      stun: stunUrls(stun, config.stunExtra),
    };
  measure("limits", start);
  return { limits, live: config.paused !== undefined };
}

async function begin(cmd: Request) {
  const start = now();
  status("connecting");
  timer = setInterval(runTick, 20);
  const [, config] = await Promise.all([
    (ready ?? loadWasm()).then(
      () => measure("wasm-wait", start),
      () => end("unsupported"),
    ),
    fetchLimits().catch(() => end("configuration")),
  ]);
  if (ended || !config) return;
  measure("prepare", start);
  transfer.limits = config.limits;
  liveLimits = config.live;
  emit({ type: "LIMITS", limits: transfer.limits });
  try {
    if (cmd.type === "JOIN") {
      role = "B";
      decode(cmd.invite);
      invite = cmd.invite;
      secret = decode(cmd.secret);
    } else {
      secret = random(32);
      openWhileCreating();
      started = now();
      const response = await fetch("/v1/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ joinVerifier: verifier(secret) }),
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
        cache: "no-store",
        credentials: "omit",
      });
      if (response.status === 429) return end("limited");
      if (!response.ok) return end("disconnect");
      const c = parse(await response.text());
      if (ended) return;
      fields(c, "roomId invite creatorTicket serverNow expiresAt");
      decode(c.roomId, 16);
      decode(c.invite);
      decode(c.creatorTicket);
      roomId = c.roomId as string;
      invite = c.invite as string;
      ticket = c.creatorTicket as string;
      sync(c, now() - started);
      measure("rooms", started);
    }
    connect();
  } catch {
    end(secret ? "disconnect" : cmd.type === "JOIN" ? "gone" : "unsupported");
  }
}
function probeSession() {
  if (hidden || probe || !alive()) return;
  if (bound && socket?.readyState === 1) {
    probe = encode(random(16));
    probeEnd = now() + probeTimeout;
    socket.send(JSON.stringify({ type: "PING", probeId: probe }));
  } else if (!socket && token) connect();
  else if (phase === "busy" || phase === "retry") unlock();
}
function command(cmd: Request) {
  if (
    !alive() ||
    !cmd ||
    typeof cmd.sessionId !== "string" ||
    !cmd.sessionId ||
    typeof cmd.requestId !== "string" ||
    !Number.isSafeInteger(Number(cmd.requestId))
  )
    return;
  if (!sessionId) {
    if (cmd.type !== "CREATE" && cmd.type !== "JOIN") return;
    sessionId = cmd.sessionId;
    requestId = cmd.requestId;
    void begin(cmd);
    return;
  }
  if (cmd.sessionId !== sessionId || Number(cmd.requestId) <= Number(requestId))
    return;
  requestId = cmd.requestId;
  if (cmd.type === "DESTROY") return end("local");
  if (cmd.type === "VISIBILITY") {
    hidden = cmd.hidden;
    if (hidden) {
      stop(direct?.id || requested || offered);
      checking = "";
      probe = "";
      probeEnd = Infinity;
    } else checking = requestId;
    return;
  }
  if (cmd.type === "CHECK_SESSION") {
    checking = requestId;
    emit({ type: "CHECKING" });
    return probeSession();
  }
  if (cmd.type === "NETWORK_HINT") {
    stop(direct?.id || requested || offered);
    // A network switch need not fire "online". Probe before replacing a live link.
    if (!hidden && token && (!socket || (bound && !checking))) probeSession();
    return;
  }
  if (cmd.type === "JOIN" && phase === "retry") {
    busyEnd = 0;
    status("connecting");
    connect();
    return;
  }
  if (hidden || epoch !== cmd.epoch) return;
  if (phase !== "active") return;
  if (cmd.type === "SIGNAL") {
    try {
      signal(cmd.signal, true);
    } catch {
      stop(direct?.id || requested || offered);
    }
    return;
  }
  if (cmd.type === "FRAME" && cmd.id === direct?.id)
    return direct.receive(cmd.data);
  if (cmd.type === "DRAIN" && cmd.id === direct?.id) return direct.drain();
  if (checking) return;
  if (cmd.type === "SEND_TEXT") {
    const { id, until } = cmd;
    decode(id, 16);
    const data =
      typeof cmd.text === "string" &&
      textRecord(cmd.text, id, textOrder ? cmd.order : undefined);
    if (!data || receipts.size >= 500 || Date.now() >= until) {
      emit({ type: "UNSENT", id });
      if (receipts.size >= 500) emit({ type: "ERROR", message: "queue" });
      return;
    }
    receipts.add(id);
    if (send(data)) emit({ type: "SENT", id });
  } else if (cmd.type === "OFFER_FILE" && cmd.file instanceof File) {
    if (
      cmd.direct !== direct?.id ||
      requested ||
      (offered && now() < offerUntil) ||
      (direct && !direct.ready)
    )
      return emit({ type: "ERROR", message: "changed" });
    (direct?.transfer ?? transfer).offer(cmd.file, cmd.kind);
  } else if (cmd.type === "DECIDE_FILE")
    (direct?.transfer ?? transfer).decide(cmd.id, cmd.accept === true);
  else if (cmd.type === "CANCEL_FILE")
    (direct?.transfer ?? transfer).cancel(cmd.id);
}
self.onmessage = (e: MessageEvent<Request>) => {
  try {
    command(e.data);
  } catch {
    end("protocol");
  }
};
function tick() {
  if (!alive()) return;
  const t = now();
  if (t >= probeEnd || t >= connectEnd || (bound && t - lastSeen >= 30000))
    return retry();
  if (t >= stageEnd) {
    if (phase === "busy") {
      retryAt = Infinity;
      status("retry");
      unlock();
      return;
    }
    return end(phase === "offline" ? "disconnect" : "protocol");
  }
  if (t >= retryAt && !hidden) connect();
  if (phase === "active") {
    transfer.tick();
    direct?.transfer.tick();
  }
}
function runTick() {
  try {
    tick();
  } catch {
    end("protocol");
  }
}
