// Playwright MCP function. Start netlab.py first. Only change the ICE path
// inside these test pages, keeping the actual negotiated DTLS fingerprints.
// Use 8 MiB with --clean-wan, 1 MiB for the original loss test.
// Use "stripe" with --dual or "single" with --repeat for full-file tests.
// true retains the historical two-room comparison with striping disabled.
async (page, sizeMiB = 1, rounds = 1, mode = false) => {
  const dual = mode === true;
  const striped = mode === "stripe" || mode === "auto";
  const benchmark = mode === "single" || striped;
  const browser = page.context().browser();
  const pages = [];
  const click = (p, s) => p.locator(s).click();
  async function connect(lane) {
    const [a, b] = await Promise.all([browser.newPage(), browser.newPage()]);
    pages.push(a, b);
    const both = (fn) => Promise.all([a, b].map(fn));
    await both(async (p, i) => {
      p.setDefaultTimeout(16000);
      await p.addInitScript(
        ({ port, stripe }) => {
          if (!stripe) {
            const post = Worker.prototype.postMessage;
            Worker.prototype.postMessage = function (msg, ...args) {
              if (msg.signal?.p2p !== "stripe")
                return post.call(this, msg, ...args);
            };
          }
          window.labs = [];
          window.payload = [0, 0];
          const Native = RTCPeerConnection;
          window.RTCPeerConnection = class extends Native {
            constructor() {
              super({ iceServers: [] });
              this.index = window.labs.push(this) - 1;
              window.lab ??= this;
            }
            createDataChannel(...args) {
              const dc = super.createDataChannel(...args);
              const send = dc.send.bind(dc);
              dc.send = (data) => {
                if (data.byteLength > 4096)
                  window.payload[this.index] += data.byteLength;
                send(data);
              };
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
                  "candidate:1 1 UDP 2130706431 127.0.0.1 " +
                  (port + 2 * this.index) +
                  " typ host",
              });
            }
            async addIceCandidate() {}
          };
        },
        { port: 41876 + 2 * lane + i, stripe: striped },
      );
    });
    await a.goto("http://localhost:5173");
    await a.locator(".language-picker select").selectOption("zh-CN");
    await a.locator("button.primary").first().click();
    await click(a, ".link button");
    await b.goto(await a.locator(".link input").inputValue());
    await b.locator(".language-picker select").selectOption("zh-CN");
    await b.locator("button.primary").first().click();
    // Let browser startup network notifications settle before requesting
    // consent. Leave all network-change revocation handlers intact.
    await a.locator("textarea").waitFor();
    await a.waitForTimeout(3000);
    await click(a, ".direct-toggle");
    await click(a, "dialog .primary");
    await click(b, "dialog .primary");
    await both((p) =>
      p.waitForFunction(
        () =>
          window.lab &&
          ["connected", "closed"].includes(window.lab.connectionState) &&
          /P2P|中转/.test(document.querySelector(".direct-toggle")?.innerText),
      ),
    );
    const connected = await both((p) =>
      p.evaluate(() => window.lab.connectionState),
    );
    const ok = connected.every((x) => x === "connected");
    if ((rounds > 1 || dual || benchmark) && !ok) {
      const failures = await both((p) =>
        p.evaluate(() =>
          performance.getEntriesByName("pianyu:fallback").map((e) => e.detail),
        ),
      );
      throw Error(
        "expected direct connection " + JSON.stringify({ connected, failures }),
      );
    }
    if (striped)
      await both((p) =>
        p.waitForFunction(
          () => performance.getEntriesByName("pianyu:dual").length === 1,
        ),
      );
    return { a, b, both, connected, ok };
  }
  async function prepare({ a, b, ok }, name, bytes) {
    if (ok) {
      await a.locator("input[type=file]:not([accept])").setInputFiles({
        name,
        mimeType: "application/octet-stream",
        buffer: Buffer.alloc(bytes, 42),
      });
      await click(a, "dialog .primary");
      await b.locator(".transfer .primary").waitFor();
      if (!(await b.locator(".transfer").innerText()).includes("P2P"))
        throw Error("unexpected relay");
    }
  }
  async function deliver({ a, b, ok }, name, text) {
    if (ok) await click(b, ".transfer .primary");
    await a.locator("textarea").fill(text);
    await click(a, ".compose-row .primary");
    await b.getByText(text, { exact: true }).waitFor();
    if (ok)
      await a
        .locator("article.mine")
        .filter({ hasText: name })
        .filter({ hasText: "已送达" })
        .waitFor({ timeout: 90000 });
  }
  try {
    const first = await connect(0);
    const { a, both, connected, ok } = first;
    const second = dual ? await connect(1) : null;
    const trials = [];
    const bytes = sizeMiB * 1048576;
    let elapsed;
    for (let i = 0; i < rounds; i++) {
      // Bracket parallel runs with single runs. Each lane is a real,
      // separately authorized room, not a change to the wire protocol.
      const order = dual ? (i % 2 ? [2, 1] : [1, 2]) : [1];
      for (const count of order) {
        const lanes = count === 2 ? [first, second] : [first];
        const name = "test-" + i + "-" + count + ".bin";
        await Promise.all(lanes.map((p) => prepare(p, name, bytes / count)));
        if (benchmark) await a.evaluate(() => window.payload.fill(0));
        const start = Date.now();
        // The concurrent text receipt must never match the file locator.
        await Promise.all(
          lanes.map((p) => deliver(p, name, "route " + i + "/" + count)),
        );
        elapsed = Date.now() - start;
        if (rounds === 1 && !dual && !benchmark) break;
        let trial;
        if (benchmark) {
          const result = await a.evaluate(() => ({
            paths: window.labs.length,
            sent: window.payload,
            drops: performance.getEntriesByName("pianyu:single").length,
            file: performance.getEntriesByName("pianyu:direct-file").at(-1)
              ?.detail.bytes,
          }));
          const paths = striped ? 2 : 1;
          const active = await both((p) =>
            p.evaluate(
              () =>
                window.labs.filter((pc) => pc.connectionState === "connected")
                  .length,
            ),
          );
          if (mode === "auto" && result.drops) {
            if (
              result.drops !== 1 ||
              result.paths !== 2 ||
              !active.every((n) => n === 1) ||
              result.file !== bytes ||
              !result.sent.some((n) => n > 0) ||
              (!i && !result.sent.every((n) => n > 0))
            )
              throw Error(
                "failed single-path recovery " + JSON.stringify(result),
              );
          } else if (
            result.paths !== paths ||
            !active.every((n) => n === paths) ||
            result.drops ||
            result.file !== bytes ||
            !result.sent.slice(0, paths).every((n) => n > 0)
          )
            throw Error("unexpected delivery " + JSON.stringify(result));
          trial = { round: i + 1, mode, elapsed, ...result };
        } else if (dual) {
          for (const { a } of lanes) {
            const delivered = await a.evaluate(
              () =>
                performance.getEntriesByName("pianyu:direct-file").at(-1)
                  ?.detail.bytes,
            );
            if (delivered !== bytes / count)
              throw Error("missing direct file receipt");
          }
          trial = { round: i + 1, count, bytes, elapsed };
        } else {
          trial = await a.evaluate(
            () =>
              performance.getEntriesByName("pianyu:queue-trial").at(-1)?.detail,
          );
          if (
            trial?.round !== i + 1 ||
            !trial.delivered ||
            trial.bytes !== bytes
          )
            throw Error("missing direct trial, use the p2p-bench build");
        }
        trials.push(trial);
        console.log(JSON.stringify(trial));
        await Promise.all(
          lanes.map(({ b }) =>
            b
              .locator("article")
              .filter({ hasText: name })
              .locator("button.icon")
              .click(),
          ),
        );
      }
    }
    if (trials.length) return trials;
    return {
      elapsed: ok ? elapsed : null,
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
    await Promise.all(pages.map((p) => p.close()));
  }
};
