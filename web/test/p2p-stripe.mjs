// Run against the production preview with P2P_ENABLED=true. Optionally set
// SINGLE_PREVIEW=1 with a pre-stripe preview running on localhost:5174.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright";

const executablePath = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
].find((p) => p && existsSync(p));
const browser = await chromium.launch({ executablePath });
const legacy = process.env.SINGLE_PREVIEW;
const bytes = Buffer.alloc(1048576 + 307);
for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 13 + (i >> 14)) % 251;

async function transfer(a, b, name) {
  await a.locator("input[type=file]:not([accept])").setInputFiles({
    name,
    mimeType: "application/octet-stream",
    buffer: bytes,
  });
  await a.locator("dialog .primary").click();
  await b.locator(".transfer .primary").waitFor();
  assert.match(await b.locator(".transfer").innerText(), /P2P/);
  await b.locator(".transfer .primary").click();
  await a
    .locator("article.mine")
    .filter({ hasText: name })
    .filter({ hasText: "已送达" })
    .waitFor();
  const download = b.waitForEvent("download");
  await b
    .locator("article")
    .filter({ hasText: name })
    .getByRole("button", { name: "下载", exact: true })
    .click();
  const parts = [];
  for await (const part of await (await download).createReadStream())
    parts.push(part);
  assert.ok(Buffer.concat(parts).equals(bytes), "wrong file content");
}

async function run(mode) {
  const a = await browser.newPage(),
    b = await browser.newPage();
  const both = (fn) => Promise.all([a, b].map(fn));
  try {
    await both(async (p) => {
      p.setDefaultTimeout(16000);
      await p.addInitScript((mode) => {
        window.pcs = [];
        window.sent = [0, 0];
        window.RTCPeerConnection = class extends RTCPeerConnection {
          constructor(opts) {
            if (mode === "setup" && window.pcs.length)
              throw Error("secondary unavailable");
            super(opts);
            this.lane = window.pcs.push(this) - 1;
          }
          createDataChannel(...args) {
            const dc = super.createDataChannel(...args);
            const send = dc.send.bind(dc);
            dc.send = (data) => {
              // Lose the final control record after all 64 full chunks.
              if (
                mode === "tail" &&
                this.lane === 0 &&
                data.byteLength > 36 &&
                data.byteLength < 300 &&
                window.sent[0] + window.sent[1] === 64
              )
                return;
              if (data.byteLength > 4096) {
                const n = ++window.sent[this.lane];
                if (mode === "stall" && this.lane === 1 && n >= 3) return;
                if (mode === "drop-" + this.lane && n === 4) {
                  dc.close();
                  throw Error("path lost");
                }
              }
              send(data);
            };
            return dc;
          }
        };
      }, mode);
    });
    await a.goto(
      mode === "old-host" ? "http://localhost:5174" : "http://localhost:5173",
    );
    await a.locator(".language-picker select").selectOption("zh-CN");
    await a.locator("button.primary").first().click();
    await a.locator(".link button").click();
    const invite = new URL(await a.locator(".link input").inputValue());
    invite.port = mode === "old-guest" ? "5174" : "5173";
    await b.goto(invite.href);
    await b.locator(".language-picker select").selectOption("zh-CN");
    await b.locator("button.primary").first().click();
    await a.locator("textarea").waitFor();
    await a.waitForTimeout(2000);
    await a.locator(".direct-toggle").click();
    await a.locator("dialog .primary").click();
    await b.locator("dialog .primary").click();
    const direct = () =>
      both((p) =>
        p.locator(".direct-toggle").filter({ hasText: "P2P" }).waitFor(),
      );
    await direct();
    const single = mode.startsWith("old-") || mode === "setup";
    if (!single)
      await both((p) =>
        p.waitForFunction(
          () => performance.getEntriesByName("pianyu:dual").length === 1,
        ),
      );
    if (!single)
      await both((p) =>
        p.locator(".direct-toggle").filter({ hasText: "P2P ×2" }).waitFor(),
      );
    if (mode === "dual") {
      await a.locator("input[type=file]:not([accept])").setInputFiles({
        name: "cancel.bin",
        mimeType: "application/octet-stream",
        buffer: Buffer.alloc(8 * 1048576, 9),
      });
      await a.locator("dialog .primary").click();
      await b.locator(".transfer .primary").click();
      await a.waitForFunction(() => window.sent.every((n) => n > 0));
      await a.locator(".transfer-progress button").click();
      await both((p) => p.locator(".transfer").waitFor({ state: "hidden" }));
      assert.equal(
        await b.locator("article").filter({ hasText: "cancel.bin" }).count(),
        0,
      );
      await a.evaluate(() => window.sent.fill(0));
    }
    await transfer(a, b, "forward.bin");
    await direct();
    const sent = await a.evaluate(() => window.sent);
    assert.ok(sent[0] > 0 && (single ? sent[1] === 0 : sent[1] > 0));
    if (mode.startsWith("drop-") || mode === "stall" || mode === "tail")
      await both((p) =>
        p.waitForFunction(
          () => performance.getEntriesByName("pianyu:single").length === 1,
        ),
      );
    await transfer(b, a, "return.bin");
    await direct();
    for (const label of await both((p) =>
      p.locator(".direct-toggle").innerText(),
    ))
      assert.equal(label.includes("×2"), mode === "dual");
    await a.locator(".direct-toggle").click();
    await both((p) =>
      p.waitForFunction(() =>
        window.pcs.every((pc) => pc.signalingState === "closed"),
      ),
    );
    for (const count of await both((p) => p.evaluate(() => window.pcs.length)))
      assert.equal(count, single ? 1 : 2);
    console.log("PASS", mode, sent);
  } finally {
    await both((p) => p.close());
  }
}
try {
  for (const scenario of [
    ...(legacy ? ["old-host", "old-guest"] : []),
    "dual",
    "setup",
    "drop-0",
    "drop-1",
    "stall",
    "tail",
  ])
    await run(scenario);
} finally {
  await browser.close();
}
