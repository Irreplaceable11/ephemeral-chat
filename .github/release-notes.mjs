import { readFileSync } from "node:fs";

const tag = process.argv[2];
const sections = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8")
  .split(/^## /m)
  .slice(1)
  .filter(section => section.split(/\r?\n/, 1)[0] === tag);
const notes = sections[0]?.slice(tag.length).trim();
if (sections.length !== 1 || !notes) {
  throw new Error(`Expected one non-empty CHANGELOG.md entry for ${tag}`);
}
console.log(notes);
