import { sha256 } from "@noble/hashes/sha2.js";
import { hkdf } from "@noble/hashes/hkdf.js";

export const utf8 = new TextEncoder();
export const random = (length: number) =>
  crypto.getRandomValues(new Uint8Array(length));
export const encode = (data: Uint8Array) =>
  btoa(String.fromCharCode(...data))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
export function check(condition: unknown): asserts condition {
  if (!condition) throw Error("Invalid record");
}
export function decode(value: unknown, size = 32) {
  check(
    typeof value === "string" && value.length === Math.ceil((size * 4) / 3),
  );
  const bytes = Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
  check(bytes.length === size && encode(bytes) === value);
  return bytes;
}
export const proof = (secret: Uint8Array) =>
  hkdf(sha256, secret, new Uint8Array(32), utf8.encode("room-v2/join"), 32);
export const verifier = (secret: Uint8Array) => encode(sha256(proof(secret)));
export function record(type: number, payload: object) {
  const bytes = utf8.encode(JSON.stringify(payload));
  const data = new Uint8Array(bytes.length + 1);
  data[0] = type;
  data.set(bytes, 1);
  return data;
}
// A 16-byte base64url ID always occupies 22 unescaped ASCII bytes.
export function textRecord(text: string, id = "A".repeat(22), order?: number) {
  if (!text.trim() || utf8.encode(text).length > 8192) return;
  const data = record(3, { id, text, order });
  const max = 48 * 1024 - 66 - 1088 - 1184; // First message in a hybrid chain
  if (data.length > max) return;
  // Trailing JSON whitespace keeps the original strict field set.
  const padded = new Uint8Array(
    Math.min(max, Math.ceil(data.length / 256) * 256),
  );
  padded.set(data);
  padded.fill(0x20, data.length);
  return padded;
}
// Control and business records have flat scalar fields only. Reject duplicate
// keys (including escaped equivalents) before accepting JSON.parse's result.
export function parse(raw: string) {
  const data = JSON.parse(raw);
  check(data && typeof data === "object" && !Array.isArray(data));
  check(
    Object.values(data).every(
      (v) =>
        typeof v === "string" ||
        typeof v === "boolean" ||
        (typeof v === "number" && Number.isSafeInteger(v) && v >= 0),
    ),
  );
  const keys = raw.match(/"(?:[^"\\]|\\.)*"\s*:/g);
  check(keys?.length === Object.keys(data).length);
  return data as Record<string, unknown>;
}
export function fields(data: object, names: string) {
  const allowed = names.split(" ");
  check(Object.keys(data).every((key) => allowed.includes(key)));
}
export function read(data: Uint8Array) {
  return parse(
    new TextDecoder("utf8", { fatal: true }).decode(data.subarray(1)),
  );
}
