import net from "node:net";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
// Build an isolated, instrumented relay. Never overwrite the release binary.
const dir = resolve("../server/target/load-test");
mkdirSync(dir, { recursive: true });
for (const f of ["src", "Cargo.toml", "Cargo.lock"])
  cpSync("../server/" + f, dir + "/" + f, { recursive: true });
const main = dir + "/src/main.rs";
const source = readFileSync(main, "utf8");
const marker = "adaptive::start(app.clone(), monitor);";
assert.ok(source.includes(marker));
writeFileSync(
  main,
  source.replace(
    marker,
    marker +
      `
    let probe = app.clone();
    std::thread::spawn(move || {
        let mut sys = sysinfo::System::new();
        let pid = sysinfo::get_current_pid().unwrap();
        let mut q = 0;
        loop {
            for _ in 0..10 {
                q = q.max((probe.limits.buffer_mib << 20) - probe.budget.available_permits());
                std::thread::sleep(Duration::from_millis(1));
            }
            sys.refresh_processes_specifics(sysinfo::ProcessesToUpdate::Some(&[pid]),false,sysinfo::ProcessRefreshKind::nothing().with_memory());
            let r = probe.registry.lock().unwrap();
            println!("STAT {} {} {} {}",sys.process(pid).unwrap().memory(),q,r.rooms.len()+r.tickets.len()+r.invitations.len(),(probe.limits.buffer_mib << 20)-probe.budget.available_permits());
            q=0;
        }
    });`,
  ),
);
execFileSync(
  "cargo",
  ["build", "--release", "--locked", "--target-dir", "target"],
  { cwd: dir, stdio: "inherit" },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const host = "127.0.0.1",
  origin = "http://localhost:5173";
const button = (p, name) => p.getByRole("button", { name, exact: true });
const click = (p, n) => button(p, n).click();
const browser = await chromium.launch({ channel: "chrome" });
console.log(browser.version());
let slow = false,
  ws = 0,
  bytes = [];
const proxy = net
  .createServer((c) => {
    const s = net.connect(18788, host);
    for (const [a, b] of [
      [c, s],
      [s, c],
    ]) {
      let due = 0,
        speed = 1250,
        id;
      const fifo = [];
      a.on("error", () => b.destroy());
      a.on("close", () =>
        setTimeout(() => b.end(), Math.max(10, due - performance.now() + 10)),
      );
      a.on("data", (data) => {
        if (a === s && data.toString("ascii", 0, 12) === "HTTP/1.1 101") {
          id = ws++;
          bytes[id] = 0;
          if (slow && id === 3) speed = 125;
        }
        if (id !== undefined) bytes[id] += data.length;
        const now = performance.now();
        due = Math.max(due, now + 50) + data.length / speed;
        if (due - now > 160) a.pause();
        fifo.push(data);
        // Timers may fire out of order. Preserve TCP byte order regardless.
        setTimeout(() => {
          const out = fifo.shift();
          if (!b.destroyed) {
            if (!b.write(out)) b.once("drain", () => a.resume());
            else if (due - performance.now() < 150) a.resume();
          }
        }, due - now);
      });
    }
  })
  .listen(8787, host);
async function pair() {
  const [a, b] = await Promise.all(
    [0, 1].map(() => browser.newPage({ locale: "zh-CN" })),
  );
  for (const p of [a, b]) p.setDefaultTimeout(12000);
  await a.goto(origin);
  await click(a, "创建临时聊天");
  await click(a, "显示链接");
  await b.goto(await a.getByLabel("邀请链接").inputValue());
  await click(b, "加入聊天");
  for (const p of [a, b]) await p.locator("textarea").waitFor();
  return [a, b];
}
async function start([a, b]) {
  const f = a.waitForEvent("filechooser");
  await click(a, "选择文件");
  await (
    await f
  ).setFiles({
    name: "large.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(10 * 1048576, 33),
  });
  await click(a, "发送文件");
  await click(b, "接收");
}
async function sample([a, b]) {
  const times = await a.evaluate(async () => {
    const t = document.querySelector("textarea"),
      sent = new Map(),
      got = new Map();
    const obs = new MutationObserver(() => {
      for (const el of document.querySelectorAll("article")) {
        const key = el.textContent.match(/msg-\d{3}/)?.[0];
        if (sent.has(key) && !got.has(key) && el.textContent.includes("已送达"))
          got.set(key, performance.now() - sent.get(key));
      }
    });
    obs.observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 100; i++) {
      const msg = "msg-" + String(i).padStart(3, "0");
      t.value = msg;
      t.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
      sent.set(msg, performance.now());
      t.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await delay(120);
    }
    for (let i = 0; i < 200 && got.size < 100; i++) await delay(50);
    obs.disconnect();
    return [...got.values()].sort((x, y) => x - y);
  });
  const seen = await b.locator("article").filter({ hasText: /msg-/ }).count();
  console.log("ACK", times.length, seen, times[49], times[94], times.at(-1));
  assert.equal(times.length, 100);
  assert.equal(seen, 100);
}
try {
  const modes = ["single", "files", "slow", "idle", "text", "same-slow"];
  for (const mode of process.argv.length > 2 ? process.argv.slice(2) : modes) {
    assert.ok(modes.includes(mode));
    slow = mode === "slow" || mode === "same-slow";
    ws = 0;
    bytes = [];
    const proc = spawn(
      dir +
        "/target/release/ephemeral-relay" +
        (process.platform === "win32" ? ".exe" : ""),
      [],
      {
        env: {
          ...process.env,
          RELAY_ADDR: host + ":18788",
          MAX_ROOMS: "2",
          PUBLIC_BANDWIDTH_MBPS: "5",
          RELAY_BUFFER_MIB: "1",
        },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    let peak = 0,
      q = 0,
      empty = false,
      n = 0;
    createInterface({ input: proc.stdout }).on("line", (l) => {
      const [, mem, h, r, b] = l.split(" ").map(Number);
      peak = Math.max(peak, mem);
      q = Math.max(q, h);
      empty = r === 0 && b === 0;
      n++;
    });
    try {
      await sleep(450);
      console.log(mode);
      const pairs = [await pair(), await pair()];
      assert.equal(
        await pairs[0][0].evaluate(
          async () =>
            (
              await fetch("/v1/rooms", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ joinVerifier: "A".repeat(43) }),
              })
            ).status,
        ),
        429,
      );
      const loaded = ["single", "files", "slow", "same-slow"].includes(mode);
      const active = loaded ? pairs.slice(0, mode === "single" ? 1 : 2) : [];
      await Promise.all(active.map(start));
      await sleep(600);
      const before = bytes.slice(),
        begin = performance.now();
      if (mode === "idle") await sleep(12500);
      else await sample(pairs[mode === "same-slow" ? 1 : 0]);
      assert.equal(ws, 4);
      console.log(
        "data",
        bytes.map((x, i) => x - before[i]),
        "ms",
        performance.now() - begin,
      );
      for (const [a] of active)
        assert.ok(await button(a, "取消传输").isVisible());
      await Promise.all(pairs.map(([a]) => click(a, "结束")));
      assert.ok(!empty);
      const t = performance.now();
      await Promise.all(
        pairs.map(([a]) => button(a, "结束并销毁").evaluate((e) => e.click())),
      );
      while (!empty && performance.now() - t < 5000) await sleep(2);
      console.log(mode, { ms: performance.now() - t, peak, q, n, empty, ws });
      assert.ok(empty);
      await Promise.all(pairs.flat().map((p) => p.close()));
    } finally {
      proc.kill();
      await sleep(250);
    }
  }
} finally {
  proxy.close();
  await browser.close();
}
