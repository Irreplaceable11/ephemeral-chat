import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH }
    : { channel: "chrome" },
);
const origin = "http://localhost:5173";
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
try {
  const ctx = await browser.newContext({ locale: "zh-CN" });
  const a = await ctx.newPage(),
    b = await ctx.newPage();
  await a.goto(origin);
  await click(a, "创建临时聊天");
  await click(a, "显示链接");
  const link = await a.getByLabel("邀请链接").inputValue();
  await b.goto(link);
  await click(b, "加入聊天");
  for (const p of [a, b]) await p.locator("textarea").waitFor();
  const worker = a.workers()[0];
  await worker.evaluate(() => {
    self.onlyA = true;
    self.times = [];
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      const type = typeof data === "string" && JSON.parse(data).type;
      if (type === "PING" && !times.length) {
        times.push(performance.now());
        const message = this.onmessage,
          close = this.onclose;
        self.late = () => {
          message.call(this, { data: "invalid" });
          close.call(this, new Event("close"));
        };
        return;
      }
      if (type === "RESUME") {
        times.push(performance.now());
        if (times.length <= 6) {
          this.close();
          return;
        }
        WebSocket.prototype.send = send;
      }
      return send.call(this, data);
    };
  });
  assert.equal(await b.workers()[0].evaluate(() => self.onlyA), undefined);
  await a.evaluate(() =>
    navigator.connection.dispatchEvent(new Event("change")),
  );
  await a
    .getByText("已恢复加密连接", { exact: true })
    .first()
    .waitFor({ timeout: 35000 });
  const gaps = await worker.evaluate(() => {
    late();
    return times.slice(1).map((x, i) => Math.round(x - times[i]));
  });
  console.log("PING to RESUME, then retry intervals (ms)", gaps);
  assert.equal(gaps.length, 6);
  assert.ok(gaps[0] >= 5000);
  for (const [i, base] of [500, 1000, 2000, 4000, 8000].entries())
    assert.ok(gaps[i + 1] >= base * 0.8 - 1 && gaps[i + 1] <= base + 500);
  const msg = "旧回调后继续聊天";
  await a.locator("textarea").fill(msg);
  await click(a, "发送");
  await a.getByText("已送达", { exact: true }).waitFor();
  await b.getByText(msg, { exact: true }).waitFor();
  assert.equal(await b.getByText(msg, { exact: true }).count(), 1);
  assert.equal(await a.getByText("已恢复加密连接", { exact: true }).count(), 1);
  await click(a, "结束");
  await click(a, "结束并销毁");
  await b.getByText("会话已结束", { exact: true }).first().waitFor();
  await b.goto(origin);
  await b.goBack();
  assert.equal(await b.locator("textarea").count(), 0);
  assert.equal((await b.goto(link)).status(), 410);
  console.log(
    "PASS independent tab workers, stale callbacks, receipt, history and invite reuse",
  );
} finally {
  await browser.close();
}
