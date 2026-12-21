import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright";

const origin = "http://localhost:5173";
const executablePath = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((p) => p && existsSync(p));
const browser = await chromium.launch({ executablePath });
const click = (page, name) =>
  page.getByRole("button", { name, exact: true }).click();
const decode = (page, selector) =>
  page
    .locator(selector)
    .first()
    .evaluate((img) => img.decode());
const requests = [];
const errors = [];
try {
  const a = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 320, height: 568 },
  });
  const b = await browser.newPage({ locale: "zh-CN" });
  for (const p of [a, b]) {
    p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (e) => {
      if (e.type() === "error" && !e.location().url.endsWith("/favicon.ico"))
        errors.push(e.text());
    });
    p.on("request", (r) => {
      if (/EmojiView-|noto-|\.webp/.test(r.url())) requests.push(r.url());
    });
  }
  async function pair() {
    await a.goto(origin);
    await click(a, "创建临时聊天");
    await click(a, "显示链接");
    await a.waitForFunction(() =>
      document.querySelector("input[readonly]")?.value.includes("#secret="),
    );
    await b.goto(await a.getByLabel("邀请链接").inputValue());
    await click(b, "加入聊天");
    for (const p of [a, b]) await p.locator("textarea").waitFor();
  }
  await pair();
  await b.locator("textarea").fill("普通消息");
  await click(b, "发送");
  await a.getByText("普通消息", { exact: true }).waitFor();
  assert.deepEqual(requests, []);
  const editor = a.locator("textarea");
  await editor.fill("前后");
  await editor.evaluate((el) => el.setSelectionRange(1, 1));
  await click(a, "表情");
  await decode(a, ".emoji-grid img");
  assert.equal(requests.filter((x) => x.endsWith(".webp")).length, 1);
  assert.ok(
    await a
      .locator("dialog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await click(a, "😂");
  assert.equal(await editor.inputValue(), "前😂后");
  await click(a, "发送");
  for (const p of [a, b]) {
    await decode(p, ".bubble .emoji-tile img");
    assert.equal(await p.locator(".bubble").last().textContent(), "前😂后");
    const copied = await p
      .locator(".bubble")
      .last()
      .evaluate((bubble) => {
        const selection = getSelection();
        selection.selectAllChildren(bubble);
        const text = selection.toString();
        selection.removeAllRanges();
        return text;
      });
    assert.equal(copied, "前😂后");
  }
  assert.equal(requests.filter((x) => x.endsWith(".webp")).length, 2);
  await click(a, "表情");
  const seen = new Set();
  for (let i = 0; i < 15; i++) {
    await decode(a, ".emoji-grid img");
    for (const name of await a
      .locator(".emoji-grid button")
      .evaluateAll((elements) => elements.map((el) => el.title)))
      seen.add(name);
    await click(a, "下一页表情");
  }
  assert.equal(seen.size, 450);
  assert.equal(new Set(requests.filter((x) => x.endsWith(".webp"))).size, 15);
  await click(a, "关闭");
  await pair();
  await click(a, "表情");
  await decode(a, ".emoji-grid img");
  const bytes = await a.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((r) => r.name.endsWith(".webp"))
      .map((r) => r.transferSize),
  );
  assert.deepEqual(bytes, [0]);
  await click(a, "关闭");
  const broken = /\/noto-4-[\w-]+\.webp$/;
  await b.route(broken, (route) =>
    route.fulfill({ contentType: "image/webp", body: "invalid" }),
  );
  const attempted = b.waitForResponse((r) => broken.test(r.url()));
  await editor.fill("👋👍🏽");
  await click(a, "发送");
  await attempted;
  await b.waitForFunction(() => {
    const bubble = document.querySelector(".bubble");
    return (
      bubble?.textContent === "👋👍🏽" && !bubble.querySelector(".emoji-tile")
    );
  });
  assert.deepEqual(errors, []);
  console.log(
    "PASS cold room, plain text, 450 emoji, cursor insertion, peer display and cached second room",
  );
} finally {
  if (errors.length) console.error(errors);
  await browser.close();
}
