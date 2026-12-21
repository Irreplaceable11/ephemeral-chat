import { defineConfig, type ViteDevServer, type PreviewServer } from "vite";
import vue from "@vitejs/plugin-vue";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";

const target = "http://127.0.0.1:8787";
function invitations(server: ViteDevServer | PreviewServer) {
  server.middlewares.use(async (req, res, next) => {
    if (!req.url?.startsWith("/r/")) return next();
    try {
      const path = req.url.split("?")[0];
      if (/^\/r\/[\w-]{43}$/.test(path)) {
        const result = await fetch(target + path, { method: "HEAD" });
        if (result.ok) return next();
        if (result.status !== 410) throw Error();
      }
      const body =
        "transformIndexHtml" in server
          ? (await readFile("index.html", "utf8")).replace(
              "<body>",
              '<body data-gone><main class="expired-invite"><h1>邀请已失效</h1><a href="/">创建新的临时聊天</a></main>',
            )
          : await readFile("dist/410.html");
      res.statusCode = 410;
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(body);
    } catch {
      res.statusCode = 503;
      res.end("Relay unavailable");
    }
  });
}
export default defineConfig({
  plugins: [
    vue(),
    {
      name: "check-invitation",
      configureServer: invitations,
      configurePreviewServer(server) {
        invitations(server);
        const dist = join(server.config.root, server.config.build.outDir);
        server.middlewares.use((req, res, next) => {
          const path = req.url?.split("?")[0] ?? "";
          const cached =
            /^\/assets\/(noto-\d+|EmojiView)-[\w-]{8}\.(webp|js|css)$/.test(
              path,
            ) && existsSync(join(dist, path));
          res.setHeader(
            "Cache-Control",
            cached ? "public, max-age=31536000, immutable" : "no-store",
          );
          next();
        });
      },
    },
  ],
  preview: {
    port: 5173,
    strictPort: true,
    headers: {
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' ws://localhost:5173; style-src 'self'; img-src 'self' blob: data:; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types vue room-worker",
    },
  },
  worker: { format: "es" },
  server: {
    port: 5173,
    strictPort: true,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    proxy: { "/v1": { target, ws: true } },
  },
});
