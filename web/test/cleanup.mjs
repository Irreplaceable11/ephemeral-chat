// Isolated local regression. Never point this at an existing deployment.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const origin = "https://127.0.0.1:18443";
const relay =
  "../server/target/debug/ephemeral-relay" +
  (process.platform === "win32" ? ".exe" : "");
assert.ok(
  existsSync(relay) && existsSync("dist/index.html"),
  "Build relay and web first",
);
const profile = mkdtempSync(join(tmpdir(), "pianyu-cleanup-"));
const children = [];
const logs = [];
const markers = [];
const text = "message-" + randomUUID();
const file = "file-" + randomUUID() + ".bin";
const content = "payload-" + randomUUID();
markers.push(text, file, content);
let browser;

async function start(command, args, env, config) {
  const child = spawn(command, args, {
    env: { ...process.env, ...env },
    windowsHide: true,
  });
  children.push(child);
  await once(child, "spawn");
  const log = [];
  logs.push(log);
  child.stderr.on("data", (chunk) => log.push(chunk));
  child.stdout.on("data", (chunk) => log.push(chunk));
  child.stdin.end(config);
}
function clean(data, label) {
  assert.ok(
    !markers.some((m) => data.includes(m)),
    "Unexpected test marker in " + label,
  );
}
const button = (p, name) => p.getByRole("button", { name, exact: true });
const visible = (p, s) => p.getByText(s, { exact: true }).first().waitFor();
async function until(check, label) {
  for (let i = 0; i < 160; i++) {
    if (await check()) return;
    await delay(50);
  }
  assert.fail(label);
}

async function storage(p) {
  const state = await p.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    databases: (await indexedDB.databases()).length,
    caches: (await caches.keys()).length,
    registrations: (await navigator.serviceWorker.getRegistrations()).length,
  }));
  assert.deepEqual(state, {
    local: 0,
    session: 0,
    databases: 0,
    caches: 0,
    registrations: 0,
  });
  assert.equal((await p.context().cookies()).length, 0);
}
async function cleared(p) {
  await until(() => !p.workers().length, "Room Worker still running");
  assert.ok(p.url() === origin + "/");
  assert.equal(
    await p
      .locator("textarea,article,.transfer,code,input[type=file],a[download]")
      .count(),
    0,
  );
  assert.equal(await button(p, "下载").count(), 0);
  clean(
    Buffer.from(
      await p.evaluate(() =>
        JSON.stringify([history.state, document.body.innerText]),
      ),
    ),
    "ended page",
  );
  await storage(p);
}
async function end(p) {
  await button(p, "结束").click();
  await button(p, "结束并销毁").click();
  await visible(p, "本机已清理");
}
async function send(p, peer) {
  await p.locator("textarea").fill(text);
  await button(p, "发送").click();
  await visible(peer, text);
  await visible(p, "已送达");
}
async function offer(a, b, bytes) {
  await a.locator("input[type=file]:not([accept])").setInputFiles({
    name: file,
    mimeType: "application/octet-stream",
    buffer: bytes,
  });
  await button(a, "发送文件").click();
  await button(b, "接收").click();
}
async function pair(run) {
  const pages = [];
  const packets = [];
  const blocks = { sent: 0, received: 0 };
  let failed = false;
  try {
    for (let i = 0; i < 2; i++) {
      const p = await browser.newPage({
        locale: "zh-CN",
        ignoreHTTPSErrors: true,
      });
      pages.push(p);
      p.setDefaultTimeout(8000);
      p.on("pageerror", () => {
        failed = true;
      });
      p.on("request", (r) => {
        const u = new URL(r.url());
        packets.push(
          Buffer.from(u.pathname + u.search),
          Buffer.from(JSON.stringify(r.headers())),
          r.postDataBuffer() ?? Buffer.alloc(0),
        );
      });
      p.on("websocket", (ws) => {
        for (const event of ["framesent", "framereceived"])
          ws.on(event, ({ payload }) => {
            packets.push(Buffer.from(payload));
            if (payload.length > 32768) {
              if (i === 0 && event === "framesent") blocks.sent++;
              if (i === 1 && event === "framereceived") blocks.received++;
            }
          });
      });
    }
    const [a, b] = pages;
    await a.goto(origin);
    await button(a, "创建临时聊天").click();
    await button(a, "显示链接").click();
    const url = new URL(await a.getByLabel("邀请链接").inputValue());
    assert.ok(url.origin === origin);
    const key = new URLSearchParams(url.hash.slice(1)).get("secret");
    assert.ok(key?.length === 43);
    markers.push(key, Buffer.from(key, "base64url"));
    await b.goto(url.href);
    await button(b, "加入聊天").click();
    await Promise.all(pages.map((p) => p.locator("textarea").waitFor()));
    await run(a, b, blocks);
    assert.equal(
      (await a.request.head(url.origin + url.pathname)).status(),
      410,
    );
    for (const packet of packets)
      clean(packet, "HTTP request or WebSocket frame");
    // The opaque invite path is expected on the wire, but never in logs.
    markers.push(url.pathname);
    assert.equal(failed, false);
  } finally {
    await Promise.all(pages.map((p) => p.close()));
  }
}

async function privacy(a, b, blocks) {
  await send(a, b);
  const bytes = Buffer.from(content.repeat(2048));
  await offer(a, b, bytes);
  await button(b, "下载").waitFor();
  await Promise.all([storage(a), storage(b)]);
  await end(a);
  await visible(b, "会话已结束");
  await Promise.all([cleared(a), cleared(b)]);
  assert.deepEqual(blocks, { sent: 2, received: 2 });
  console.log(
    "PASS T09 active and ended storage, DOM, worker shutdown and relay frames",
  );
}

// Only the disposable test Worker sees this clock. Relay deadlines are
// checked separately against the actual room state in server/src/tests.
function fastForward(ms) {
  const before = performance.now.bind(performance);
  performance.now = () => before() + ms;
}

async function interruptFile(a, b, blocks, expire) {
  const worker = a.workers()[0];
  await worker.evaluate((expire) => {
    const send = WebSocket.prototype.send;
    let chunks = 0;
    WebSocket.prototype.send = function (data) {
      if (data instanceof Uint8Array && data[1] === 3) {
        if (data.length > 32768) chunks++;
        // Ten full chunks. Withhold chunk 10 or the first record after it
        // (FIN). Control frames, including DESTROY, still go through.
        if (chunks === 10 && (expire || data.length < 32768)) {
          self.held = true;
          return;
        }
      }
      send.call(this, data);
    };
  }, expire);
  await offer(a, b, Buffer.alloc(10 * 32768, content));
  await until(
    () => worker.evaluate(() => self.held),
    "Attachment boundary not reached",
  );
  const bytes = (expire ? 9 : 10) * 32768;
  await b.waitForFunction(
    (n) => document.querySelector("progress")?.value === n,
    bytes,
  );
  assert.equal(await button(b, "下载").count(), 0);
  if (expire) {
    await worker.evaluate(fastForward, 1_801_000);
    await visible(a, "房间已到期");
  } else await end(a);
  await visible(b, "会话已结束");
  await Promise.all([cleared(a), cleared(b)]);
  assert.deepEqual(blocks, { sent: bytes / 32768, received: bytes / 32768 });
  console.log(
    expire
      ? "PASS T06 local expiry at 90%"
      : "PASS T06 manual destruction before FIN delivery",
  );
}

async function disconnect(p) {
  // Stop all traffic on this page only, including any new RESUME attempts.
  await p.workers()[0].evaluate(() => {
    WebSocket.prototype.send = function () {
      this.close();
    };
  });
  await p.evaluate(() => dispatchEvent(new Event("online")));
  await p
    .getByText(/文字最多等待/)
    .first()
    .waitFor();
}
async function offlineEnd(a, b) {
  await send(a, b);
  // Keep the previously registered callback to deliver already queued
  // events after destruction, even though the Worker has been terminated.
  await a.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (command, ...rest) {
      if (command.type === "NETWORK_HINT" && !window.deliverLate) {
        const receive = this.onmessage.bind(this);
        window.deliverLate = () => {
          for (const event of [
            { type: "REVALIDATED" },
            {
              type: "STATUS",
              phase: "active",
              epoch: command.epoch + 1,
              remainingMs: 10000,
            },
            {
              type: "TEXT",
              text: "late",
              id: "late",
              epoch: command.epoch + 1,
            },
            {
              type: "ATTACHMENT",
              epoch: command.epoch + 1,
              offer: { name: "late.bin", id: "late" },
              blob: new Blob(["late"]),
            },
          ])
            receive(
              new MessageEvent("message", { data: { ...command, ...event } }),
            );
        };
      }
      post.call(this, command, ...rest);
    };
  });
  await disconnect(a);
  await a.locator("textarea").fill("待发-" + text);
  await button(a, "发送").click();
  await visible(a, "等待发送");
  await end(a);
  await cleared(a);
  let reopened = false;
  a.on("websocket", () => {
    reopened = true;
  });
  await a.evaluate(() => {
    window.deliverLate();
    delete window.deliverLate;
    dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("resume"));
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await a.waitForTimeout(1100);
  await visible(a, "本机已清理");
  await cleared(a);
  assert.equal(reopened, false);
  assert.equal(await b.locator(".bubble").count(), 1);
  // The disconnected participant cannot deliver DESTROY to the relay.
  await end(b);
  await cleared(b);
  console.log(
    "PASS T08/T36 offline end, stale callbacks, no reconnect or queued delivery",
  );
}
async function expireWhileRetrying(a, b) {
  await send(a, b);
  const worker = a.workers()[0];
  await worker.evaluate(fastForward, 1_780_000);
  await disconnect(a);
  await worker.evaluate(fastForward, 21_000);
  await visible(a, "房间已到期");
  await a.evaluate(() => dispatchEvent(new Event("online")));
  await cleared(a);
  await end(b);
  await cleared(b);
  console.log("PASS T34 deadline while reconnecting");
}
async function historyReturn(a, b) {
  await send(a, b);
  await b.goto("about:blank");
  await b.goBack();
  await b.locator("h1,h2").first().waitFor();
  assert.equal(await b.locator("textarea,article,.transfer").count(), 0);
  assert.ok(!b.url().includes("#secret="));
  clean(Buffer.from(await b.locator("body").innerText()), "history return");
  await storage(b);
  if (await button(a, "结束").isVisible()) await end(a);
  await cleared(a);
  console.log("PASS T08 back navigation does not restore the room");
}

async function rendererExit(a, b) {
  await send(a, b);
  // Only the guest tab in our disposable browser. No unload handlers.
  const cdp = await b.context().newCDPSession(b);
  await cdp.send("Network.enable");
  let status;
  cdp.on("Network.responseReceived", ({ type, response }) => {
    if (type === "Document") status = response.status;
  });
  const crashed = b.waitForEvent("crash");
  // The command itself can be interrupted by the requested crash.
  const request = cdp.send("Page.crash").catch((error) => error);
  await crashed;
  await a
    .getByText(/对方暂时离线/)
    .first()
    .waitFor();
  // Playwright keeps the original Page marked as crashed. Reload and
  // inspect the same tab via its DevTools session.
  await cdp.send("Page.reload", { ignoreCache: true });
  await until(() => status !== undefined, "No document after renderer restart");
  assert.equal(status, 410);
  await until(async () => {
    const { result } = await cdp.send("Runtime.evaluate", {
      expression: "document.body?.innerText",
      returnByValue: true,
    });
    if (!result.value?.includes("邀请已失效")) return false;
    clean(Buffer.from(result.value), "renderer restart");
    return true;
  }, "Guest did not reach expired-invitation page");
  const { result } = await cdp.send("Runtime.evaluate", {
    expression:
      "!location.hash && !document.querySelector('textarea,article') && !localStorage.length && !sessionStorage.length",
  });
  assert.equal(result.value, true);
  await cdp.detach();
  await request;
  await end(a);
  await cleared(a);
  console.log("PASS T08 guest renderer crash and reload");
}

try {
  await start(relay, [], {
    RELAY_ADDR: "127.0.0.1:18787",
    FRONTEND_ORIGIN: origin,
    P2P_ENABLED: "false",
    STUN_ENABLED: "false",
  });
  const config = readFileSync("../Caddyfile", "utf8")
    .replace(
      "admin off",
      "admin off\n\tskip_install_trust\n\tauto_https disable_redirects",
    )
    .replace("root * /srv", "bind 127.0.0.1\n\ttls internal\n\troot * ./dist")
    .replaceAll("127.0.0.1:8787", "127.0.0.1:18787");
  assert.ok(
    config.includes("skip_install_trust") &&
      config.includes("bind 127.0.0.1") &&
      config.includes("127.0.0.1:18787"),
    "Caddyfile changed, check the local test overrides",
  );
  await start(
    process.env.CADDY_BIN ?? "caddy",
    ["run", "--config", "-", "--adapter", "caddyfile"],
    {
      DOMAIN: "127.0.0.1:18443",
      APPDATA: profile,
      XDG_DATA_HOME: profile,
      XDG_CONFIG_HOME: profile,
    },
    config,
  );
  const executablePath = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find((p) => p && existsSync(p));
  browser = await chromium.launch({ executablePath });
  const probe = await browser.newPage({ ignoreHTTPSErrors: true });
  await until(async () => {
    assert.ok(
      children.every((c) => c.exitCode === null),
      "Local process failed to start",
    );
    return (
      await probe.request
        .get(origin + "/v1/limits", { timeout: 1000 })
        .catch(() => null)
    )?.ok();
  }, "Local preview unavailable");
  await probe.close();
  await pair(privacy);
  await pair((a, b, blocks) => interruptFile(a, b, blocks, true));
  await pair((a, b, blocks) => interruptFile(a, b, blocks, false));
  await pair(offlineEnd);
  await pair(expireWhileRetrying);
  await pair(historyReturn);
  await pair(rendererExit);
  assert.ok(children.every((c) => c.exitCode === null));
} finally {
  await browser?.close();
  for (const c of children.reverse()) {
    if (c.pid && c.exitCode === null && c.signalCode === null) {
      const closed = once(c, "close");
      c.kill();
      await closed;
    }
  }
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
for (const log of logs) {
  assert.ok(log.length > 0);
  clean(Buffer.concat(log), "proxy or relay logs");
}
console.log("PASS T09 Caddy and relay logs");
