export const defaultLimits = {
  fileMiB: 10,
  imageMiB: 2,
  targetKiB: 400,
  bulkKbps: 2333,
  paused: false,
};
export type Limits = typeof defaultLimits;

// Pure parsing only. Resolving endpoints or constructing RTC objects here
// would expose network information before consent.
export function stunUrls(first: unknown, extra: unknown): string[] {
  const urls = new Set<string>();
  const rest =
    typeof extra === "string" && extra.length <= 800 ? extra.split(",", 3) : [];
  for (const entry of [first, ...rest]) {
    if (typeof entry !== "string" || entry.length > 264) continue;
    const value = entry.trim().toLowerCase();
    const match = /^stun:(\[[a-f0-9:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(
      value,
    );
    if (!match || (match[2] && (+match[2] === 0 || +match[2] > 65535)))
      continue;
    const host = match[1];
    if (host.startsWith("[")) {
      try {
        new URL("https://" + host);
      } catch {
        continue;
      }
    } else if (
      host.length > 253 ||
      host
        .split(".")
        .some(
          (label) =>
            !label ||
            label.length > 63 ||
            label.startsWith("-") ||
            label.endsWith("-"),
        )
    )
      continue;
    urls.add(value);
  }
  return [...urls];
}

export function parseLimits(data: Record<string, unknown>): Limits {
  function integer(key: string, max: number, min = 1) {
    const n = data[key];
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min || n > max)
      throw Error("Invalid relay limits");
    return n;
  }
  const imageMiB = integer("imageMiB", 10);
  if (data.paused !== undefined && typeof data.paused !== "boolean")
    throw Error("Invalid relay limits");
  return {
    fileMiB: integer("fileMiB", 25),
    imageMiB,
    targetKiB: integer("targetKiB", imageMiB * 1024),
    bulkKbps: integer("bulkKbps", 1_000_000, 128),
    paused: data.paused === true,
  };
}
