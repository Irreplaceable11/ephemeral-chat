// Pass as filename to Playwright MCP. Deterministic lock lifecycle test.
async (page) => {
  const browser = page.context().browser();
  const [a, b] = await Promise.all([browser.newPage(), browser.newPage()]);
  const both = (fn) => Promise.all([a, b].map(fn));
  const click = (p, s) => p.locator(s).click();
  const expect = async (p, requests, active) =>
    p.waitForFunction(
      ([r, n]) => window.wake.requests === r && window.wake.active === n,
      [requests, active],
      { timeout: 4000 },
    );
  const manual = () => click(a, "aside .wake input");
  async function offer(name, size = 1048576) {
    await a
      .locator("input[type=file]:not([accept])")
      .setInputFiles({
        name,
        mimeType: "application/octet-stream",
        buffer: Buffer.alloc(size, 42),
      });
    await click(a, "dialog .primary");
    await b.locator(".transfer .primary").waitFor();
  }
  const accept = () => click(b, ".transfer .primary");
  const ended = () =>
    both((p) => p.locator(".transfer").waitFor({ state: "hidden" }));
  try {
    await both(async (p) => {
      p.setDefaultTimeout(8000);
      await p.addInitScript(() => {
        const wake = (window.wake = { requests: 0, active: 0, mode: "ok" });
        Object.defineProperty(navigator, "wakeLock", {
          configurable: true,
          value: {
            async request(type) {
              if (type !== "screen") throw Error();
              wake.requests++;
              if (wake.mode === "deny")
                throw new DOMException("denied", "NotAllowedError");
              if (wake.mode === "delay")
                await new Promise((resolve) => (wake.resolve = resolve));
              const lock = new EventTarget();
              lock.released = false;
              lock.release = async () => {
                if (lock.released) return;
                lock.released = true;
                wake.active--;
                lock.dispatchEvent(new Event("release"));
              };
              wake.active++;
              return lock;
            },
          },
        });
      });
    });
    await a.goto("http://localhost:5173");
    await a.locator(".language-picker select").selectOption("zh-CN");
    await a.locator("button.primary").first().click();
    await click(a, ".link button");
    await b.goto(await a.locator(".link input").inputValue());
    await b.locator(".language-picker select").selectOption("zh-CN");
    await b.locator("button.primary").first().click();
    await a.locator("textarea").waitFor();
    await offer("decline.bin");
    await both((p) => expect(p, 0, 0));
    await click(b, ".transfer .actions button:first-child");
    await ended();
    await offer("manual.bin");
    await manual();
    await expect(a, 1, 1);
    await accept();
    await both((p) => expect(p, 1, 1));
    await ended();
    await expect(a, 1, 1);
    await expect(b, 1, 0);
    await manual();
    await expect(a, 1, 0);
    await b.evaluate(() => (window.wake.mode = "delay"));
    await offer("cancel.bin");
    await accept();
    await expect(a, 2, 1);
    await expect(b, 2, 0);
    await click(a, ".transfer-progress button");
    await ended();
    await b.evaluate(() => window.wake.resolve());
    await both((p) => expect(p, 2, 0));
    await b.evaluate(() => (window.wake.mode = "deny"));
    await offer("denied.bin", 65536);
    await accept();
    await ended();
    await both((p) => expect(p, 3, 0));
    await b.locator("article").filter({ hasText: "denied.bin" }).waitFor();
    await b.evaluate(() => (window.wake.mode = "ok"));
    await click(a, ".direct-toggle");
    await click(a, "dialog .primary");
    await click(b, "dialog .primary");
    await both((p) =>
      p.locator(".direct-toggle").filter({ hasText: "P2P" }).waitFor(),
    );
    await offer("direct.bin", 4194304);
    await accept();
    await ended();
    await both((p) => expect(p, 4, 0));
    await a
      .locator("article")
      .filter({ hasText: "direct.bin" })
      .filter({ hasText: "已送达" })
      .waitFor();
    await offer("hidden.bin", 8388608);
    await accept();
    await both((p) => expect(p, 5, 1));
    await b.evaluate(() =>
      dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })),
    );
    await both((p) => expect(p, 5, 0));
    return "PASS waiting, decline, manual override, cancellation, delayed grant, denial, direct delivery and pagehide";
  } finally {
    await both((p) => p.close());
  }
}
