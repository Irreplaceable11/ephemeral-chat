export const defaultLimits = {
  fileMiB: 10,
  imageMiB: 2,
  targetKiB: 400,
  bulkKbps: 3500,
  paused: false,
};
export type Limits = typeof defaultLimits;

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
