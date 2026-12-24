import { chromium, firefox, webkit } from "playwright";
import assert from "node:assert/strict";
const origin = "http://localhost:5173/";
const button = (p, name) => p.getByRole("button", { name, exact: true });
const click = (p, n) => button(p, n).click();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function text(a, b, msg) {
  const input = a.locator("textarea");
  await input.fill(msg);
  await click(a, "发送");
  await b.getByText(msg, { exact: true }).waitFor();
  await a
    .locator("article")
    .filter({ hasText: msg })
    .getByText("已送达")
    .waitFor();
}
async function code(p) {
  const small = !(await p.locator("aside summary").isVisible());
  if (small) await click(p, "会话详情");
  await p.locator("summary:visible").click();
  const value = await p.locator("code:visible").innerText();
  assert.ok(value.trim());
  if (small) await click(p, "关闭");
  return value;
}
async function file(a, b, image = false, cancel = false) {
  const chooser = a.waitForEvent("filechooser");
  await click(a, image ? "选择图片" : "选择文件");
  const data = image
    ? await a.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 4000;
        c.height = 3000;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "red";
        ctx.fillRect(0, 0, 1200, 900);
        return c.toDataURL().split(",")[1];
      })
    : null;
  await (
    await chooser
  ).setFiles(
    image
      ? {
          name: "photo.png",
          mimeType: "image/png",
          buffer: Buffer.from(data, "base64"),
        }
      : {
          name: "sample.bin",
          mimeType: "application/octet-stream",
          buffer: Buffer.alloc(cancel ? 8388608 : 65537, 89),
        },
  );
  await click(a, image ? "发送图片" : "发送文件");
  await click(b, "接收");
  if (cancel) {
    await wait(350);
    await click(a, "取消传输");
    return;
  }
  if (!image) {
    await button(b, "下载").waitFor();
    return;
  }
  await click(b, "预览");
  await b.waitForFunction(
    () => document.querySelector("canvas.preview")?.width > 0,
  );
  const samples = await b
    .locator("canvas.preview")
    .evaluate((c) => [
      c.width,
      c.height,
      ...[0.1, 0.9].map((k) =>
        Array.from(
          c.getContext("2d").getImageData(c.width * k, c.height * k, 1, 1).data,
        ),
      ),
    ]);
  console.log("preview", samples);
  assert.equal(samples[0] * 3, samples[1] * 4);
  assert.ok(
    samples[2][0] > 240 && samples[2][3] === 255 && samples[3][3] === 0,
  );
  await click(b, "关闭");
}
const desktop = await firefox.launch();
let other;
try {
  const mobile = process.env.ANDROID_CDP;
  other = mobile
    ? await chromium.connectOverCDP(mobile, { timeout: 12000 })
    : await webkit.launch();
  console.log(desktop.version(), other.version());
  const f = await desktop.newPage({ locale: "zh-CN" });
  let w;
  if (mobile) {
    const session = await other.newBrowserCDPSession();
    const created = other.contexts()[0].waitForEvent("page", { timeout: 8000 });
    await session.send("Target.createTarget", { url: origin });
    w = await created;
    await w.waitForURL(origin, { timeout: 8000 });
  } else w = await other.newPage({ locale: "zh-CN" });
  const [a, b] = process.env.REVERSE ? [w, f] : [f, w];
  for (const p of [a, b]) p.setDefaultTimeout(10000);
  if (a === f)
    await a.addInitScript(() => {
      for (const k of ["share", "clipboard"])
        Object.defineProperty(navigator, k, { value: undefined });
    });
  await a.goto(origin);
  await click(a, "创建临时聊天");
  await button(a, "复制链接").waitFor();
  if (a === f) {
    assert.equal(await button(a, "系统分享").count(), 0);
    await click(a, "复制链接");
    await a.getByText("请手动复制选中的链接").first().waitFor();
    assert.ok(
      await a
        .getByLabel("邀请链接")
        .evaluate(
          (e) =>
            e.selectionStart === 0 &&
            e.selectionEnd === e.value.length &&
            e.value.length > 0,
        ),
    );
    await click(a, "二维码");
    await a.waitForFunction(() => {
      const pixels = document
        .querySelector("canvas.qr")
        ?.getContext("2d")
        .getImageData(0, 0, 100, 100).data;
      return (
        pixels?.some(
          (x, i) => i % 4 === 0 && x === 0 && pixels[i + 3] === 255,
        ) && pixels.some((x, i) => i % 4 === 0 && x === 255)
      );
    });
    await click(a, "关闭");
    console.log("fallback OK");
  }
  if (await button(a, "显示链接").isVisible()) await click(a, "显示链接");
  const link = await a.getByLabel("邀请链接").inputValue();
  await b.goto(link);
  await click(b, "加入聊天");
  for (const p of [a, b]) await p.locator("textarea").waitFor();
  await text(a, b, "自动确认");
  assert.equal(await code(a), await code(b));
  console.log("code OK");
  await text(b, a, "反向文字");
  if (mobile) {
    const input = w.locator("textarea");
    const height = () => w.evaluate(() => visualViewport.height);
    const h = await height();
    await input.click();
    await wait(750);
    await input.fill("第一行\n第二行\n第三行\n第四行\n第五行");
    await input.evaluate((e) =>
      e.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          bubbles: true,
        }),
      ),
    );
    await wait(300);
    assert.ok((await input.inputValue()).includes("第五行"));
    const visible = await height();
    console.log("keyboard", h, visible);
    assert.ok(visible < h, "Soft keyboard did not shrink the viewport");
    for (const control of [input, button(w, "发送")]) {
      const box = await control.boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= visible);
    }
    await input.fill("");
    await input.blur();
    await wait(500);
  }
  await file(f, w, false, true);
  await Promise.all([text(f, w, "取消后甲"), text(w, f, "取消后乙")]);
  console.log("cancel OK");
  await file(a, b);
  console.log("file OK");
  await file(a, b, true);
  await click(a, "结束");
  await click(a, "结束并销毁");
  await b.getByText("会话已结束", { exact: true }).first().waitFor();
  for (const p of [a, b]) {
    await p.reload();
    assert.equal(await p.locator("textarea").count(), 0);
  }
  assert.equal((await f.goto(link)).status(), 410);
  console.log("destroy OK");
  await w.close();
} finally {
  await desktop.close();
  await other?.close();
}
