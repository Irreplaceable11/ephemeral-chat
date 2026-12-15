import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
process.chdir("dist");
const hash = (path, encoding) =>
  createHash("sha256").update(readFileSync(path)).digest(encoding);
const html = readFileSync("index.html", "utf8").replace(
  /<script ([^>]*?)src="\/([^"]+)"/g,
  (_, attrs, path) =>
    "<script " +
    attrs +
    'integrity="sha256-' +
    hash(path, "base64") +
    '" src="/' +
    path +
    '"',
);
if (!html.includes('integrity="sha256-')) throw Error("Missing entry script");
writeFileSync("index.html", html);
writeFileSync(
  "410.html",
  html.replace(
    "<body>",
    '<body data-gone><main class="expired-invite"><h1>邀请已失效</h1><a href="/">创建新的临时聊天</a></main>',
  ),
);
const files = readdirSync(".", { recursive: true, withFileTypes: true })
  .filter((x) => x.isFile())
  .map((x) =>
    [x.parentPath, x.name].join("/").replaceAll("\\", "/").replace(/^\.\//, ""),
  )
  .sort();
writeFileSync(
  "SHA256SUMS",
  files.map((path) => hash(path, "hex") + "  " + path + "\n").join(""),
);
