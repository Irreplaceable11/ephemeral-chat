import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
const origin = process.env.CHAT_ORIGIN ?? "http://localhost:5173";
const executablePath = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((p) => p && existsSync(p));
const browser = await chromium.launch({ executablePath });
const a = await browser.newPage({
  locale: "zh-CN",
  viewport: { width: 1280, height: 800 },
});
const b = await browser.newPage({
  locale: "en-US",
  viewport: { width: 320, height: 690 },
});
const language = (p) => p.locator(".language-picker select");
const button = (p, name) => p.getByRole("button", { name, exact: true });
const click = (p, name) => button(p, name).click();
const visible = (p, text) =>
  p.getByText(text, { exact: true }).first().waitFor();
const errors = [];
const messageStatus = (page, text) =>
  page.locator("article").filter({ hasText: text }).locator("small");
async function holdRecord(page) {
  await page.workers()[0].evaluate(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (data instanceof Uint8Array && data[1] === 3) {
        WebSocket.prototype.send = send;
        self.releaseRecord = () => send.call(this, data);
        self.dropRecord = () => this.close();
        return;
      }
      send.call(this, data);
    };
  });
}
async function disconnect(page) {
  await page.workers()[0].evaluate(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      WebSocket.prototype.send = send;
      this.close();
    };
  });
  await page.evaluate(() => dispatchEvent(new Event("online")));
}
async function interruptRelay(page) {
  await page.workers()[0].evaluate(() => {
    const send = WebSocket.prototype.send;
    self.restoreRelay = () => (WebSocket.prototype.send = send);
    WebSocket.prototype.send = function () {
      this.close();
    };
  });
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await page
    .getByText(/文字最多等待/)
    .first()
    .waitFor();
}
async function restoreRelay(page) {
  await page.workers()[0].evaluate(() => self.restoreRelay());
  await page.evaluate(() => dispatchEvent(new Event("online")));
}
function advanceClock(ms) {
  const before = performance.now.bind(performance);
  const wall = Date.now;
  performance.now = () => before() + ms;
  Date.now = () => wall() + ms;
}
for (const p of [a, b]) {
  p.setDefaultTimeout(8000);
  p.on("pageerror", (e) => errors.push(e.name));
  p.on("console", (e) => {
    if (e.type() === "error" && e.text().includes("Content Security Policy"))
      errors.push("CSP: " + e.text().split("https:")[0].slice(0, 120));
  });
}
try {
  await b.goto(origin);
  await button(b, "Start a private chat").waitFor();
  assert.equal(await b.locator("html").getAttribute("lang"), "en");
  await language(b).selectOption("zh-CN");
  await b.reload();
  await button(b, "创建临时聊天").waitFor();
  await language(b).selectOption("auto");
  await b.reload();
  await button(b, "Start a private chat").waitFor();
  await language(b).selectOption("zh-CN");
  console.log("PASS browser language, saved preference and reset");
  await a.emulateMedia({ colorScheme: "light" });
  // Hold the speculative download across the click. Limits must not wait for it.
  const context = a.context();
  const calls = [];
  context.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/v1/limits" || path === "/v1/rooms") calls.push(path);
  });
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const wasm = /\.wasm(?:\?|$)/;
  const requested = context.waitForEvent("request", (r) => wasm.test(r.url()));
  await context.route(wasm, async (route) => {
    await gate;
    await route.continue();
  });
  await a.goto(origin);
  await requested;
  const preheated = a.workers()[0];
  await a.evaluate(() => {
    dispatchEvent(new Event("offline"));
    dispatchEvent(new Event("online"));
  });
  const theme = (p) => p.getByRole("combobox", { name: "主题" });
  const expectTheme = (p, value) =>
    p.locator('html[data-theme="' + value + '"] .theme-picker').waitFor();
  assert.equal(await theme(a).inputValue(), "system");
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [667, 320],
    [768, 1024],
    [1024, 768],
    [1440, 900],
  ]) {
    await a.setViewportSize({ width, height });
    for (const colorScheme of ["dark", "light"]) {
      await a.emulateMedia({ colorScheme });
      await expectTheme(a, colorScheme);
      assert.ok(
        await a.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const bounds = await button(a, "创建临时聊天").boundingBox();
      assert.ok(
        bounds.y >= 0 && bounds.y + bounds.height <= height,
        width + " " + colorScheme,
      );
    }
  }
  console.log(
    "PASS both home themes fit six viewports with visible create button",
  );
  await a.setViewportSize({ width: 1280, height: 800 });
  await a.locator(".bubbles").waitFor();
  await a.emulateMedia({ colorScheme: "dark" });
  await a.locator(".rings").waitFor();
  assert.equal(await a.locator(".bubbles").isVisible(), false);
  await theme(a).selectOption("light");
  await expectTheme(a, "light");
  await a.emulateMedia({ colorScheme: "light" });
  await a.emulateMedia({ colorScheme: "dark" });
  await expectTheme(a, "light");
  assert.deepEqual(calls, []);
  const gotLimits = context.waitForEvent("response", (r) =>
    r.url().endsWith("/v1/limits"),
  );
  await click(a, "创建临时聊天");
  await gotLimits;
  assert.deepEqual(calls, ["/v1/limits"]);
  release();
  await button(a, "复制链接").waitFor();
  await context.unroute(wasm);
  assert.equal(a.workers()[0], preheated);
  assert.deepEqual(calls, ["/v1/limits", "/v1/rooms"]);
  assert.equal(
    await a.evaluate(
      () => performance.getEntriesByName("pianyu:create-total").length,
    ),
    1,
  );
  const stages = await preheated.evaluate(() =>
    Object.fromEntries(
      performance
        .getEntriesByType("measure")
        .map(({ name, startTime, duration }) => [
          name,
          { startTime, duration },
        ]),
    ),
  );
  for (const stage of [
    "wasm-init",
    "limits",
    "prepare",
    "rooms",
    "ws-open",
    "ws-wait",
    "bind",
  ])
    assert.ok(stages["pianyu:" + stage], stage);
  const rooms = stages["pianyu:rooms"];
  assert.ok(stages["pianyu:ws-open"].startTime <= rooms.startTime);
  assert.ok(
    stages["pianyu:bind"].startTime >= rooms.startTime + rooms.duration,
  );
  console.log(
    "PASS idle preload, concurrent limits, worker reuse and local timings",
  );
  await theme(a).selectOption("system");
  await expectTheme(a, "dark");
  await click(a, "显示链接");
  await a.waitForFunction(() =>
    document.querySelector("input[readonly]")?.value.includes("#secret="),
  );
  const url = await a.getByLabel("邀请链接").inputValue();
  assert.match(url, /\/r\/[\w-]{43}#secret=[\w-]{43}$/);
  assert.equal((await b.goto(url)).status(), 200);
  await button(b, "加入聊天").waitFor();
  await theme(b).selectOption("dark");
  await expectTheme(b, "dark");
  assert.equal(new URL(b.url()).hash, "");
  // Hold A's encrypted READY (the second ratchet record after CONFIRM).
  const worker = a.workers()[0];
  await worker.evaluate(() => {
    const send = WebSocket.prototype.send;
    let records = 0;
    WebSocket.prototype.send = function (data) {
      if (data instanceof Uint8Array && data[1] === 3 && ++records === 2) {
        WebSocket.prototype.send = send;
        self.releaseReady = () => send.call(this, data);
        return;
      }
      send.call(this, data);
    };
  });
  await click(b, "加入聊天");
  await a.locator("textarea").waitFor();
  assert.equal(await b.locator("textarea:visible").count(), 0);
  assert.equal(await b.locator("aside code").count(), 0);
  await worker.evaluate(() => self.releaseReady());
  await b.locator("textarea").waitFor();
  assert.equal(await a.locator("aside code").isVisible(), false);
  await a.locator("aside summary").click();
  const code = await a.locator("aside code").innerText();
  assert.match(code, /^[A-F0-9]{4}( [A-F0-9]{4}){7}$/);
  await click(b, "会话详情");
  await b.locator("dialog summary").click();
  assert.equal(await b.locator("dialog code").innerText(), code);
  await click(b, "关闭");
  const oversized = "\u0001".repeat(8192);
  await a.locator("textarea").fill(oversized);
  await a.locator("textarea").press("Enter");
  await visible(a, "消息过长，请分条发送");
  assert.equal(await a.locator("textarea").inputValue(), oversized);
  await a.locator("textarea").fill("");
  for (const p of [a, b]) {
    assert.equal(await button(p, "一致").count(), 0);
    assert.equal(await p.getByText(/已核对/).count(), 0);
    assert.equal(await p.locator("aside code").textContent(), code);
  }
  assert.equal((await a.request.get(url.split("#")[0])).status(), 410);
  const gone = await browser.newPage({ locale: "zh-CN" });
  assert.equal((await gone.goto(url)).status(), 410);
  await visible(gone, "邀请已失效");
  await gone.waitForURL(origin + "/");
  await language(gone).selectOption("en");
  await visible(gone, "Invite expired");
  await gone.close();
  console.log("PASS invitation, 410, automatic entry and delayed peer READY");
  for (const [sender, receiver, message] of [
    [a, b, "测试 <b>hello</b>"],
    [b, a, "收到 👋"],
  ]) {
    await sender.locator("textarea").fill(message);
    await click(sender, "发送");
    await visible(receiver, message);
    await visible(sender, "已送达");
  }
  const draft = "主题切换保留草稿";
  for (const p of [a, b]) {
    const original = p.workers()[0];
    const remaining = async () => {
      const [, minutes, seconds] = (
        await p.locator(".timer").innerText()
      ).match(/(\d+):(\d+)/);
      return Number(minutes) * 60 + Number(seconds);
    };
    const before = await remaining();
    await p.locator("textarea").fill(draft);
    await language(p).selectOption("en");
    await visible(p, "Delivered");
    await visible(p, "收到 👋");
    await button(p, "Send").waitFor();
    assert.equal(await p.locator("textarea").inputValue(), draft);
    assert.equal(p.workers()[0], original);
    assert.ok(
      await p.evaluate(
        () => document.querySelector(".topbar").scrollWidth <= innerWidth,
      ),
    );
    await language(p).selectOption("zh-CN");
    await visible(p, "已送达");
    for (const value of ["light", "dark", "light"]) {
      await theme(p).selectOption(value);
      await expectTheme(p, value);
      assert.equal(await p.locator("textarea").inputValue(), draft);
      assert.equal(p.workers()[0], original);
      await visible(p, "收到 👋");
      const after = await remaining();
      assert.ok(after <= before && before - after < 10);
    }
    await p.locator("textarea").fill("");
  }
  await theme(b).selectOption("dark");
  console.log(
    "PASS system and manual themes preserve Worker, messages, countdown and draft",
  );
  await holdRecord(b);
  await a.locator("textarea").fill("延迟回执");
  await click(a, "发送");
  await visible(b, "延迟回执");
  await messageStatus(a, "延迟回执").filter({ hasText: "已发送" }).waitFor();
  assert.equal(await messageStatus(a, "延迟回执").innerText(), "已发送");
  await b.workers()[0].evaluate(() => self.releaseRecord());
  await messageStatus(a, "延迟回执").filter({ hasText: "已送达" }).waitFor();

  await b.evaluate(() =>
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })),
  );
  await b.locator("textarea").waitFor({ state: "hidden" });
  await a.locator("textarea").fill("后台消息");
  await click(a, "发送");
  await messageStatus(a, "后台消息").filter({ hasText: "已送达" }).waitFor();
  assert.equal(await b.getByText("后台消息", { exact: true }).count(), 0);
  // T29. Hold the foreground probe so the covered state is observable.
  const coveredWorker = b.workers()[0];
  await coveredWorker.evaluate(() => {
    const send = WebSocket.prototype.send;
    self.probeCount = 0;
    WebSocket.prototype.send = function (data) {
      if (typeof data !== "string" || JSON.parse(data).type !== "PING")
        return send.call(this, data);
      self.probeCount++;
      self.releaseProbe = () => {
        WebSocket.prototype.send = send;
        send.call(this, data);
      };
    };
  });
  await b.evaluate(async () => {
    for (let i = 0; i < 3; i++) {
      dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      document.dispatchEvent(new Event("visibilitychange"));
      dispatchEvent(new Event("online"));
      await new Promise(requestAnimationFrame);
    }
  });
  for (let i = 0; i < 40; i++) {
    if (await coveredWorker.evaluate(() => self.probeCount)) break;
    await b.waitForTimeout(25);
  }
  assert.equal(await coveredWorker.evaluate(() => self.probeCount), 1);
  assert.equal(await b.getByText("后台消息", { exact: true }).count(), 0);
  assert.equal(await b.locator("textarea").isVisible(), false);
  await coveredWorker.evaluate(() => self.releaseProbe());
  await visible(b, "后台消息");
  assert.equal(b.workers()[0], coveredWorker);
  assert.equal(await b.getByText("已恢复加密连接", { exact: true }).count(), 0);
  console.log(
    "PASS sent before receipt, delivered while covered, plaintext only after resume",
  );
  for (const width of [320, 390, 768, 1024, 1440]) {
    await b.setViewportSize({ width, height: 690 });
    assert.equal(await b.locator("aside").isVisible(), width >= 1024);
    await b.waitForTimeout(100);
    assert.ok(
      await b.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  console.log("PASS text, receipts and viewport widths");
  const limits = await (await a.request.get(origin + "/v1/limits")).json();
  assert.ok(
    (await a.locator("aside").innerText()).includes(
      `文件上限 ${limits.fileMiB} MiB`,
    ),
  );
  const oversizedFile = a.waitForEvent("filechooser");
  await click(a, "选择文件");
  await (
    await oversizedFile
  ).setFiles({
    name: "too-big.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(limits.fileMiB * 1048576 + 1),
  });
  await visible(a, `请选择不超过 ${limits.fileMiB} MiB 的非空文件`);
  const chooser = a.waitForEvent("filechooser");
  await click(a, "选择文件");
  const bytes = Buffer.alloc(65537, 89);
  await (
    await chooser
  ).setFiles({
    name: "example.bin",
    mimeType: "application/octet-stream",
    buffer: bytes,
  });
  await click(a, "发送文件");
  await click(b, "接收");
  const download = b.waitForEvent("download");
  await click(b, "下载");
  const stream = await (await download).createReadStream();
  const parts = [];
  for await (const part of stream) parts.push(part);
  assert.deepEqual(Buffer.concat(parts), bytes);
  console.log("PASS three-chunk attachment verified byte-for-byte");
  const image = await b.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 44;
    canvas.height = 26;
    canvas.getContext("2d").fillRect(0, 0, 12, 12);
    return canvas.toDataURL().split(",")[1];
  });
  const selectImage = b.waitForEvent("filechooser");
  await click(b, "选择图片");
  await (
    await selectImage
  ).setFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from(image, "base64"),
  });
  await click(b, "发送图片");
  await click(a, "接收");
  await click(a, "预览");
  await a.waitForFunction(
    () => document.querySelector("canvas.preview")?.width === 44,
  );
  await a.keyboard.press("Escape");
  console.log("PASS PNG re-encoding, transfer and preview");
  // A deterministic high-entropy image with one fully transparent corner.
  const large = await b.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 900;
    const ctx = canvas.getContext("2d");
    const pixels = ctx.createImageData(1200, 900);
    let seed = 37;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels.data[i] = seed >>> 24;
      pixels.data[i + 1] = (seed >>> 16) & 255;
      pixels.data[i + 2] = (seed >>> 8) & 255;
      pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    ctx.clearRect(0, 0, 80, 80);
    return canvas.toDataURL().split(",")[1];
  });
  const original = Buffer.from(large, "base64");
  const largePicker = b.waitForEvent("filechooser");
  await click(b, "选择图片");
  await (
    await largePicker
  ).setFiles({ name: "large.png", mimeType: "image/png", buffer: original });
  await button(b, "发送图片").waitFor();
  const dialog = b.locator("dialog[open]");
  const info = await dialog.innerText();
  const match = info.match(/([\d.]+) (B|KiB|MiB)\b/);
  assert.ok(match, info);
  const sizeKiB =
    Number(match[1]) * { B: 1 / 1024, KiB: 1, MiB: 1024 }[match[2]];
  assert.ok(
    sizeKiB <= limits.imageMiB * 1024 && sizeKiB < original.length / 1024,
  );
  if (limits.targetKiB === 400) assert.ok(sizeKiB <= 400);
  assert.equal(
    await b.evaluate(
      () =>
        document
          .querySelector("dialog[open] canvas")
          .getContext("2d")
          .getImageData(0, 0, 1, 1).data[3],
    ),
    0,
  );
  await b.keyboard.press("Escape");
  console.log(
    "PASS image compression and transparency",
    Math.round(original.length / 1024),
    "KiB ->",
    sizeKiB,
    "KiB",
  );
  await holdRecord(b);
  await a.locator("textarea").fill("断线前未确认");
  await click(a, "发送");
  await visible(b, "断线前未确认");
  await messageStatus(a, "断线前未确认")
    .filter({ hasText: "已发送" })
    .waitFor();
  for (const [i, p] of [a, b].entries()) {
    await disconnect(p);
    await Promise.all(
      [a, b].map((page) =>
        page.getByText("已恢复加密连接", { exact: true }).nth(i).waitFor(),
      ),
    );
  }
  await messageStatus(a, "断线前未确认")
    .filter({ hasText: "已送达" })
    .waitFor();
  assert.equal(await messageStatus(a, "后台消息").innerText(), "已送达");
  for (const page of [a, b])
    assert.equal(await page.locator("aside code").textContent(), code);
  assert.equal(await b.getByText("断线前未确认", { exact: true }).count(), 1);
  console.log("PASS lost receipt is recovered without duplicate display");
  // Drop the encrypted text itself and close the sender while the page is
  // suspended. A hidden client must wait for foreground revalidation.
  await holdRecord(a);
  await a.locator("textarea").fill("未抵达的文字");
  await click(a, "发送");
  await messageStatus(a, "未抵达的文字")
    .filter({ hasText: "已发送" })
    .waitFor();
  await a.evaluate(() => document.dispatchEvent(new Event("freeze")));
  await a.locator("textarea").waitFor({ state: "hidden" });
  await a.workers()[0].evaluate(() => self.dropRecord());
  await b.getByText(/文字最多等待/).waitFor();
  assert.equal(await b.getByText("未抵达的文字", { exact: true }).count(), 0);
  assert.equal(await button(b, "选择图片").isDisabled(), true);
  for (const text of ["离线第一条", "离线第二条"]) {
    await b.locator("textarea").fill(text);
    await click(b, "发送");
    await messageStatus(b, text).filter({ hasText: "等待发送" }).waitFor();
  }
  assert.equal(await a.locator("textarea").isVisible(), false);
  // If both pages were hidden, checking a live connection to the relay
  // alone must not reveal history while the other peer is still offline.
  await b.evaluate(() => document.dispatchEvent(new Event("freeze")));
  await b.locator("textarea").waitFor({ state: "hidden" });
  await b.evaluate(() => document.dispatchEvent(new Event("resume")));
  await b.locator(".stage h2").filter({ hasText: "对方暂时离线" }).waitFor();
  assert.equal(await b.locator("textarea").isVisible(), false);
  await a.evaluate(() => {
    document.dispatchEvent(new Event("resume"));
    dispatchEvent(new Event("online"));
  });
  await visible(b, "未抵达的文字");
  await messageStatus(a, "未抵达的文字")
    .filter({ hasText: "已送达" })
    .waitFor();
  for (const text of ["离线第一条", "离线第二条"]) {
    await messageStatus(b, text).filter({ hasText: "已送达" }).waitFor();
  }
  assert.deepEqual(
    await a.locator(".bubble").filter({ hasText: /^离线/ }).allTextContents(),
    ["离线第一条", "离线第二条"],
  );
  assert.equal(await a.getByText("未抵达的文字", { exact: true }).count(), 1);
  console.log(
    "PASS frozen socket loss, ordered foreground queue and re-encrypted retry",
  );
  await a.locator("textarea").fill("续连成功");
  await click(a, "发送");
  await visible(b, "续连成功");
  console.log("PASS automatic resumes and new encrypted text");

  // A network change can leave the socket apparently OPEN with no reply.
  await a.workers()[0].evaluate(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string" && JSON.parse(data).type === "PING") {
        WebSocket.prototype.send = send;
        return;
      }
      send.call(this, data);
    };
  });
  await a.evaluate(() =>
    navigator.connection.dispatchEvent(new Event("change")),
  );
  await a.getByText("已恢复加密连接", { exact: true }).nth(3).waitFor();
  await visible(b, "续连成功");
  console.log(
    "PASS network change without online event and silent probe timeout",
  );

  // Negotiate a legacy client on the next connection. An unconfirmed text
  // must stay unknown rather than being replayed to a peer without dedup.
  await holdRecord(b);
  await a.locator("textarea").fill("旧端未确认");
  await click(a, "发送");
  await visible(b, "旧端未确认");
  await b.workers()[0].evaluate(() => {
    self.WebSocket = class extends WebSocket {
      constructor(url) {
        super(url, ["room-limits-v1"]);
      }
    };
    self.dropRecord();
  });
  await a.getByText("已恢复加密连接", { exact: true }).nth(4).waitFor();
  assert.equal(await messageStatus(a, "旧端未确认").innerText(), "状态未知");
  assert.equal(await b.getByText("旧端未确认", { exact: true }).count(), 1);
  await b.locator("textarea").fill("兼容旧版");
  await click(b, "发送");
  await visible(a, "兼容旧版");
  await messageStatus(b, "兼容旧版").filter({ hasText: "已送达" }).waitFor();
  console.log("PASS legacy negotiation disables automatic text retries");
  await click(a, "结束");
  await click(a, "结束并销毁");
  await visible(a, "本机已清理");
  await visible(b, "会话已结束");
  for (const page of [a, b])
    assert.equal(await page.locator("code").count(), 0);
  assert.equal(await b.locator("textarea").count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS destruction and CSP");
  await a.goto(origin);
  await click(a, "创建临时聊天");
  await click(a, "显示链接");
  await a.waitForFunction(() =>
    document.querySelector("input[readonly]")?.value.includes("#secret="),
  );
  await b.goto(await a.getByLabel("邀请链接").inputValue());
  await click(b, "加入聊天");
  await Promise.all([a, b].map((p) => p.locator("textarea").waitFor()));
  // Corrupt the next Noise handshake in this test only.
  await a.workers()[0].evaluate(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (data instanceof Uint8Array && data[1] === 1) {
        WebSocket.prototype.send = send;
        data[data.length - 1] ^= 1;
      }
      send.call(this, data);
    };
  });
  await disconnect(b);
  await visible(b, "安全检查失败");
  await visible(a, "会话已结束");
  for (const p of [a, b]) assert.equal(await p.locator("textarea").count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS failed resume authentication closes both sessions");

  // T35. Drop the first successful resume response before the Worker sees it.
  await a.goto(origin);
  await click(a, "创建临时聊天");
  await click(a, "显示链接");
  await b.goto(await a.getByLabel("邀请链接").inputValue());
  await click(b, "加入聊天");
  await Promise.all([a, b].map((p) => p.locator("textarea").waitFor()));
  await b.workers()[0].evaluate(() => {
    const Original = WebSocket;
    // The current connection is an Original, only retries use the subclass.
    const send = Original.prototype.send;
    Original.prototype.send = function () {
      Original.prototype.send = send;
      this.close();
    };
    self.WebSocket = class extends Original {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", (event) => {
          if (
            typeof event.data !== "string" ||
            JSON.parse(event.data).type !== "RESUMED"
          )
            return;
          self.WebSocket = Original;
          event.stopImmediatePropagation();
          // The connection was lost here. Discard its queued PAIRED as well.
          this.onmessage = null;
          this.close();
        });
      }
    };
  });
  await b.evaluate(() => dispatchEvent(new Event("online")));
  await visible(b, "原会话已结束，请重新创建邀请");
  assert.equal(await b.locator("textarea").count(), 0);
  await click(a, "结束");
  await click(a, "结束并销毁");
  await visible(a, "本机已清理");
  console.log("PASS a lost RESUMED response ends the stale session");

  await a.goto(origin);
  await click(a, "创建临时聊天");
  await click(a, "显示链接");
  await b.goto(await a.getByLabel("邀请链接").inputValue());
  await click(b, "加入聊天");
  await Promise.all([a, b].map((p) => p.locator("textarea").waitFor()));
  await interruptRelay(a);
  await b
    .getByText(/文字最多等待/)
    .first()
    .waitFor();
  for (const i of [1, 2, 3]) {
    for (const p of [a, b]) {
      await p.locator("textarea").fill((p === a ? "A" : "B") + i);
      await click(p, "发送");
    }
  }
  await restoreRelay(a);
  for (const p of [a, b]) {
    await visible(p, p === a ? "B3" : "A3");
    assert.deepEqual(await p.locator(".bubble").allTextContents(), [
      "A1",
      "B1",
      "A2",
      "B2",
      "A3",
      "B3",
    ]);
  }
  console.log("PASS concurrent offline texts converge in both views");

  // Lose the client-side connection without delivering a FIN to the relay.
  // Keep the old socket alive but silent, as on a Wi-Fi to cellular switch.
  await a.workers()[0].evaluate(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function () {
      WebSocket.prototype.send = send;
      this.close = () => {};
      this.dispatchEvent(new CloseEvent("close"));
    };
  });
  const switched = Date.now();
  await a.evaluate(() => dispatchEvent(new Event("online")));
  await a
    .getByText(/文字最多等待/)
    .first()
    .waitFor();
  const queued = "换网期间发送";
  await a.locator("textarea").fill(queued);
  await click(a, "发送");
  await messageStatus(a, queued).filter({ hasText: "已送达" }).waitFor();
  for (const p of [a, b]) {
    assert.equal(await p.getByText(queued, { exact: true }).count(), 1);
  }
  console.log(
    "PASS silent old socket, queued text delivered in",
    Date.now() - switched,
    "ms",
  );

  if (await button(a, "中转 · 直连").isVisible()) {
    await click(a, "中转 · 直连");
    await click(a, "请求直连");
    await click(b, "保持中转");
    await click(a, "中转 · 直连");
    await a.getByText(/秒后可再次请求直连/).waitFor();
    assert.ok(await button(a, "请求直连").isDisabled());
    await a.evaluate(advanceClock, 31000);
    await a.waitForFunction(() =>
      [...document.querySelectorAll("button")].some(
        (el) => el.innerText === "请求直连" && !el.disabled,
      ),
    );
    await click(a, "保持中转");
    console.log("PASS repeated direct request shows cooldown");
  }

  await interruptRelay(a);
  await a.evaluate(advanceClock, 290000);
  await a.evaluate(() => dispatchEvent(new Event("online")));
  await a.waitForTimeout(500);
  assert.ok(await a.locator("textarea").isVisible());
  await a.evaluate(advanceClock, 18000);
  await a.locator("textarea").waitFor({ state: "hidden" });
  await a.getByText(/已暂停发送/).waitFor();
  // Only the client clock advanced. The relay can still accept a resume.
  await restoreRelay(a);
  await a.locator("textarea").fill("恢复后可以发送");
  await click(a, "发送");
  await visible(b, "恢复后可以发送");
  console.log("PASS retries do not extend local queueing past five minutes");
  await interruptRelay(b);
  await a
    .getByText(/对方暂时离线/)
    .first()
    .waitFor();
  await click(a, "结束");
  await click(a, "结束并销毁");
  await visible(a, "本机已清理");
  await restoreRelay(b);
  await visible(b, "原会话已结束，请重新创建邀请");
  console.log("PASS a lost paired room is distinct from an expired invite");

  await a.goto(origin);
  await click(a, "创建临时聊天");
  await button(a, "显示链接").waitFor();
  await a.reload();
  await a
    .getByText(/重新创建邀请/)
    .first()
    .waitFor();
  await button(a, "创建临时聊天").waitFor();
  assert.equal(await a.locator(".bubble").count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS reload explains how to start over without retaining chat");
  // T18. A missing module must stop creation, including after preloading.
  const roomsBefore = calls.filter((path) => path === "/v1/rooms").length;
  await context.route(wasm, (route) => route.abort());
  await a.goto(origin);
  await click(a, "创建临时聊天");
  await visible(a, "浏览器不支持此加密方式");
  assert.equal(
    calls.filter((path) => path === "/v1/rooms").length,
    roomsBefore,
  );
  assert.equal(await a.locator("textarea").count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS unavailable WASM prevents room creation");
} catch (error) {
  console.error(
    errors,
    await Promise.all([a, b].map((p) => p.locator("h1,h2").allTextContents())),
  );
  throw error;
} finally {
  await browser.close();
}
