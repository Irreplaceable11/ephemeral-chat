// Playwright MCP function. Start netlab.py first. Only change the ICE path
// inside these test pages, keeping the actual negotiated DTLS fingerprints.
// Use 8 MiB with --clean-wan, 1 MiB for the original loss test.
async (page, sizeMiB = 1) => {
  const browser = page.context().browser();
  const [a, b] = await Promise.all([browser.newPage(), browser.newPage()]);
  const both = (fn) => Promise.all([a, b].map(fn));
  try {
    await both(async (p, i) => {
      p.setDefaultTimeout(16000);
      await p.addInitScript((port) => {
        const Native = RTCPeerConnection;
        window.RTCPeerConnection = class extends Native {
          constructor() {
            super({ iceServers: [] });
            window.lab = this;
          }
          createDataChannel(...args) {
            const dc = super.createDataChannel(...args);
            window.lowMarks = [];
            dc.addEventListener("bufferedamountlow", () => {
              const marks = window.lowMarks;
              if (marks.at(-1) !== dc.bufferedAmountLowThreshold)
                marks.push(dc.bufferedAmountLowThreshold);
            });
            return dc;
          }
          async setRemoteDescription(desc) {
            desc.sdp = desc.sdp.replace(
              /^a=(?:candidate:|end-of-candidates).*\r?\n/gm,
              "",
            );
            await super.setRemoteDescription(desc);
            await super.addIceCandidate({
              sdpMLineIndex: 0,
              candidate:
                "candidate:1 1 UDP 2130706431 127.0.0.1 " + port + " typ host",
            });
          }
          async addIceCandidate() {}
        };
      }, 41876 + i);
    });
    const click = (p, s) => p.locator(s).click();
    await a.goto("http://localhost:5173");
    await a.locator(".language-picker select").selectOption("zh-CN");
    await a.locator("button.primary").first().click();
    await click(a, ".link button");
    await b.goto(await a.locator(".link input").inputValue());
    await b.locator(".language-picker select").selectOption("zh-CN");
    await b.locator("button.primary").first().click();
    await click(a, ".direct-toggle");
    await click(a, "dialog .primary");
    await click(b, "dialog .primary");
    await both((p) =>
      p.waitForFunction(
        () =>
          window.lab &&
          /P2P|中转/.test(document.querySelector(".direct-toggle")?.innerText),
      ),
    );
    const connected = await both((p) =>
      p.evaluate(() => window.lab.connectionState),
    );
    const ok = connected.every((x) => x === "connected");
    let started;
    if (ok) {
      await a.locator("input[type=file]:not([accept])").setInputFiles({
        name: "test.bin",
        mimeType: "application/octet-stream",
        buffer: Buffer.alloc(sizeMiB * 1048576, 42),
      });
      await click(a, "dialog .primary");
      await b.locator(".transfer .primary").waitFor();
      started = Date.now();
      await click(b, ".transfer .primary");
    }
    await a.locator("textarea").fill("route test");
    await click(a, ".compose-row .primary");
    await b.getByText("route test", { exact: true }).waitFor();
    if (ok)
      await a
        .locator("article.mine")
        .filter({ hasText: "test.bin" })
        .filter({ hasText: "已送达" })
        .waitFor({ timeout: 90000 });
    return {
      elapsed: ok ? Date.now() - started : null,
      lowMarks: await a.evaluate(() => window.lowMarks),
      records: ok
        ? await both((p) =>
            p.evaluate(async () =>
              [...(await window.lab.getStats()).values()]
                .filter((x) => x.type === "data-channel")
                .map((x) => x.messagesSent),
            ),
          )
        : [],
      connected,
      text: true,
      file: ok,
      stats: await both((p) =>
        p.evaluate(async () => {
          if (window.lab.signalingState === "closed") return null;
          const stats = await window.lab.getStats();
          return [...stats.values()]
            .filter((x) => x.type === "candidate-pair" && x.nominated)
            .map((x) => [x.bytesSent, x.bytesReceived, x.currentRoundTripTime]);
        }),
      ),
    };
  } finally {
    await a.close();
    await b.close();
  }
}
