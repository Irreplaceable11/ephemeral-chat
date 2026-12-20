// Pass this file as filename to Playwright MCP browser_run_code_unsafe.
// Local preview with P2P enabled and relay file limit >=10 MiB.
async (page) => {
  const browser = page.context().browser(),
    a = await browser.newPage(),
    b = await browser.newPage({ viewport: { width: 320, height: 690 } });
  const results = [],
    errors = [];
  let forwarded = 0;
  const check = (ok, stage) => {
    if (!ok) throw Error(stage);
  };
  const click = (p, s) => p.locator(s).click();
  const state = async (text) =>
    Promise.all(
      [a, b].map((p) =>
        p.locator(".direct-toggle").filter({ hasText: text }).waitFor(),
      ),
    );
  const ask = async (p) => {
    await click(p, ".direct-toggle");
    await click(p, "dialog .primary");
  };
  const connect = async () => {
    await ask(a);
    await click(b, "dialog .primary");
    await state("P2P");
  };
  const message = async () => {
    await a.locator("textarea").fill("parallel");
    await click(a, ".compose-row .primary");
    await a
      .locator("article.mine")
      .filter({ hasText: "parallel" })
      .filter({ hasText: "已送达" })
      .waitFor();
  };
  async function file(mib, direct, interrupt = false) {
    const name = (direct ? "direct" : "relay") + mib + ".bin";
    await a.evaluate(
      ({ mib, name }) => {
        const d = new DataTransfer(),
          part = new Uint8Array(1048576);
        part.fill(123);
        d.items.add(new File(Array(mib).fill(part), name));
        const input = document.querySelector("input[type=file]:not([accept])");
        input.files = d.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { mib, name },
    );
    await click(a, "dialog .primary");
    await b.locator(".transfer .primary").waitFor();
    const before = forwarded;
    const start = Date.now();
    check(
      (await b.locator(".transfer").innerText()).includes(
        direct ? "P2P" : "中转",
      ),
      "unexpected offer route",
    );
    await click(b, ".transfer .primary");
    if (interrupt) {
      await b.waitForTimeout(100);
      await b.evaluate(() => dispatchEvent(new Event("offline")));
      await state("中转");
      await a.locator(".transfer").waitFor({ state: "hidden" });
      check(
        !(await b.locator("article").filter({ hasText: name }).count()),
        "partial success",
      );
      return;
    }
    if (mib === 50) await message();
    await a
      .locator("article.mine")
      .filter({ hasText: name })
      .waitFor({ timeout: 90000 });
    const elapsed = Date.now() - start;
    const bytes = forwarded - before;
    check(direct ? bytes < 100000 : bytes >= mib * 1048576, "incorrect route");
    results.push({
      mib,
      direct,
      elapsed,
      bytes,
      heap: await b.evaluate(() => window.peak),
    });
    await b
      .locator("article")
      .filter({ hasText: name })
      .locator("button.icon")
      .click();
  }
  try {
    for (const p of [a, b]) {
      p.setDefaultTimeout(14000);
      p.on("pageerror", (e) => errors.push(e.name));
      p.on("websocket", (ws) =>
        ws.on("framereceived", ({ payload }) => {
          if (typeof payload !== "string") forwarded += payload.length;
        }),
      );
      await p.addInitScript(() => {
        localStorage.clear();
        window.peak = 0;
        setInterval(
          () =>
            (window.peak = Math.max(
              window.peak,
              performance.memory?.usedJSHeapSize || 0,
            )),
          50,
        );
        window.count = 0;
        window.RTCPeerConnection = new Proxy(RTCPeerConnection, {
          construct(T, args) {
            window.count++;
            const pc = new T(...args);
            window.pc = pc;
            return pc;
          },
        });
      });
    }
    await a.goto("http://localhost:5173");
    await a.locator(".language-picker select").selectOption("zh-CN");
    await a.locator("button.primary").first().click();
    await click(a, ".link button");
    await b.goto(await a.locator(".link input").inputValue());
    await b.locator(".language-picker select").selectOption("zh-CN");
    await b.locator("button.primary").first().click();
    await state("中转");
    await ask(b);
    await a.locator("dialog").waitFor();
    await a.keyboard.press("Escape");
    await state("中转");
    const promptAt = Date.now();
    await ask(a);
    await b.locator("dialog").waitFor();
    for (const p of [a, b])
      check(await p.evaluate(() => window.count === 0), "early RTC");
    await click(b, "dialog .primary");
    await state("P2P");
    check(
      await b.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "mobile overflow",
    );
    for (const size of [1, 10, 50, 100]) await file(size, true);
    await b.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 24;
      canvas.toBlob((blob) => {
        const input = document.querySelector("input[accept]");
        const dt = new DataTransfer();
        dt.items.add(new File([blob], "test.png", { type: "image/png" }));
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    });
    await click(b, "dialog .primary");
    await click(a, ".transfer .primary");
    await a.getByText("预览", { exact: true }).click();
    await a.keyboard.press("Escape");
    await click(b, ".direct-toggle");
    await state("中转");
    for (const p of [a, b])
      check(
        await p.evaluate(() => window.pc.signalingState === "closed"),
        "resource leak",
      );
    for (const size of [1, 10]) await file(size, false);
    if (Date.now() - promptAt < 31000)
      await a.waitForTimeout(31000 - (Date.now() - promptAt));
    await connect();
    await file(99, true, true);
    check(errors.length === 0, "page errors " + errors.join());
    return results;
  } catch (error) {
    const states = await Promise.all(
      [a, b].map((p) =>
        p.evaluate(() => ({
          rtc: window.pc?.connectionState,
          offers: document.querySelectorAll(".transfer").length,
          fallbacks: performance.getEntriesByName("pianyu:fallback").length,
        })),
      ),
    );
    throw Error(
      JSON.stringify({
        completed: results.length,
        errors,
        states,
        kind: error.name,
      }),
    );
  } finally {
    await a.close();
    await b.close();
  }
}
