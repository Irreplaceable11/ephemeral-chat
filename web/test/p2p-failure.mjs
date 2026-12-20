// Playwright MCP function. Run against the local production preview.
async (page) => {
  const browser = page.context().browser();
  const run = async (scenario) => {
    const a = await browser.newPage(),
      b = await browser.newPage();
    const both = (fn) => Promise.all([a, b].map(fn));
    const text = (label) =>
      both((p) =>
        p.locator(".direct-toggle").filter({ hasText: label }).waitFor(),
      );
    const click = (p, selector) => p.locator(selector).click();
    try {
      await both(async (p) => {
        p.setDefaultTimeout(18000);
        await p.addInitScript((scenario) => {
          window.connections = [];
          if (scenario === "tamper") {
            const send = RTCDataChannel.prototype.send;
            RTCDataChannel.prototype.send = function (data) {
              if (data instanceof ArrayBuffer && data.byteLength > 1024) {
                RTCDataChannel.prototype.send = send;
                new Uint8Array(data)[data.byteLength - 1] ^= 1;
                window.corrupted = true;
              }
              return send.call(this, data);
            };
          }
          if (scenario === "withdraw") {
            const post = Worker.prototype.postMessage;
            Worker.prototype.postMessage = function (data, ...args) {
              if (data.signal?.p2p === "accept") {
                window.releaseGrant = () => post.call(this, data, ...args);
                return;
              }
              return post.call(this, data, ...args);
            };
          }
          const Original = RTCPeerConnection;
          window.RTCPeerConnection = class extends Original {
            constructor(options) {
              super(options);
              window.connections.push(this);
            }
            setRemoteDescription(desc) {
              if (scenario === "fingerprint") {
                desc.sdp = desc.sdp.replace(
                  /(a=fingerprint:sha-256 )[0-9A-F:]+/i,
                  "$1" + "AB:".repeat(31) + "CD",
                );
              }
              return super.setRemoteDescription(desc);
            }
          };
        }, scenario);
      });
      await a.goto("http://localhost:5173");
      await a.locator(".language-picker select").selectOption("zh-CN");
      await a.locator("button.primary").first().click();
      await click(a, ".link button");
      await b.goto(await a.locator(".link input").inputValue());
      await b.locator(".language-picker select").selectOption("zh-CN");
      await b.locator("button.primary").first().click();
      await text("中转");
      await click(a, ".direct-toggle");
      await click(a, "dialog .primary");
      await b.locator("dialog").waitFor();
      if (scenario === "withdraw") {
        await click(b, "dialog .primary");
        await b.waitForFunction(() => !!window.releaseGrant);
        await click(a, ".direct-toggle");
        await text("中转");
        await b.evaluate(() => window.releaseGrant());
      } else if (scenario === "cancel") {
        await click(a, ".direct-toggle");
      } else {
        await click(b, "dialog .primary");
        if (scenario !== "fingerprint") {
          await text("P2P");
          if (scenario === "tamper") {
            await a.locator("input[type=file]:not([accept])").setInputFiles({
              name: "integrity.bin",
              mimeType: "application/octet-stream",
              buffer: Buffer.alloc(65536, 42),
            });
            await click(a, "dialog .primary");
            await click(b, ".transfer .primary");
            await text("中转");
            if (
              !(await a.evaluate(() => window.corrupted)) ||
              (await b.locator("article .attachment").count())
            )
              throw Error("corrupt file accepted");
          } else if (scenario === "resume") {
            await b.workers()[0].evaluate(() => {
              const send = WebSocket.prototype.send;
              WebSocket.prototype.send = function () {
                WebSocket.prototype.send = send;
                this.close();
              };
            });
            await b.locator("textarea").fill("disconnect");
            await click(b, ".compose-row .primary");
            await both((p) =>
              p.getByText("已恢复加密连接", { exact: true }).waitFor(),
            );
          } else {
            await a.locator(".topbar button.danger").click();
            await click(a, "dialog .destructive");
            await both((p) =>
              p.locator(".conversation").waitFor({ state: "detached" }),
            );
          }
        }
      }
      if (scenario !== "destroy") {
        await text("中转");
        await a.locator("textarea").fill("still online");
        await click(a, ".compose-row .primary");
        await b.getByText("still online", { exact: true }).waitFor();
      }
      const checks = await both((p) =>
        p.evaluate(() => [
          window.connections.length,
          window.connections.every((pc) => pc.signalingState === "closed"),
        ]),
      );
      if (
        !checks.every(
          ([count, closed]) =>
            closed &&
            count === (["cancel", "withdraw"].includes(scenario) ? 0 : 1),
        )
      )
        throw Error("connection cleanup");
      return scenario;
    } finally {
      await a.close();
      await b.close();
    }
  };
  const passed = [];
  for (const scenario of [
    "cancel",
    "withdraw",
    "fingerprint",
    "tamper",
    "resume",
    "destroy",
  ])
    passed.push(await run(scenario));
  return passed;
}
