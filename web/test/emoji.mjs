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
const requests = [];
const catalogs = [];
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
      if (/\/emoji(?:\.json|-[\w-]+\.js)/.test(r.url())) catalogs.push(p);
      if (
        ["image", "font"].includes(r.resourceType()) &&
        !r.url().endsWith("/favicon.ico")
      )
        requests.push(r.url());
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
  assert.equal(catalogs.length, 0);
  const editor = a.locator("textarea");
  await editor.fill("前后");
  await editor.evaluate((el) => el.setSelectionRange(1, 1));
  await click(a, "表情");
  await a.locator(".emoji-grid").waitFor();
  assert.equal(await a.locator(".emoji-grid img").count(), 0);
  assert.ok(
    await a
      .locator("dialog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await click(a, "😂");
  assert.equal(await editor.inputValue(), "前😂后");
  await click(a, "发送");
  for (const p of [a, b]) {
    await p.getByText("前😂后", { exact: true }).waitFor();
    assert.equal(await p.locator(".bubble img").count(), 0);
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
  assert.equal(catalogs.includes(b), false);
  await click(a, "表情");
  const seen = new Set();
  for (let i = 0; i < 15; i++) {
    await a.locator(".emoji-grid").waitFor();
    for (const name of await a.locator(".emoji-grid button").allTextContents())
      seen.add(name);
    await click(a, "下一页表情");
  }
  assert.equal(seen.size, 450);
  assert.deepEqual(requests, []);
  await click(a, "关闭");
  await pair();
  await click(a, "表情");
  await a.locator(".emoji-grid").waitFor();
  await click(a, "上一页表情");
  await a.getByText("15 / 15", { exact: true }).waitFor();
  await click(a, "关闭");
  const message = "👋👍🏽👩‍👩‍👧‍👦🇨🇳❤︎☀" + "😂".repeat(70);
  await editor.fill(message);
  await click(a, "发送");
  await b.getByText(message, { exact: true }).waitFor();
  assert.equal(await b.locator(".bubble").textContent(), message);
  assert.equal(await b.locator(".bubble *").count(), 0);
  assert.deepEqual(requests, []);
  assert.equal(catalogs.includes(b), false);
  assert.deepEqual(errors, []);
  console.log(
    "PASS 450 native emoji, selection, copy, encrypted Unicode and no image or font requests",
  );
} finally {
  if (errors.length) console.error(errors);
  await browser.close();
}
