import groups from "./emoji.json" with { type: "json" };

export const pageSize = 30;
export const pages = groups.length;
export const tokens = groups.flat();
const ids = new Map(tokens.map((token, id) => [token, id]));
// Never split an unsupported family, skin tone, flag or text-style sequence.
const segmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;

// Bound DOM expansion for peer input. All other text stays selectable.
export function parts(text: string) {
  const result: { text: string; id?: number }[] = [];
  if (!segmenter) return [{ text }];
  let start = 0;
  let count = 0;
  for (const { segment, index } of segmenter.segment(text)) {
    const id = ids.get(segment);
    if (id === undefined) continue;
    if (index > start) result.push({ text: text.slice(start, index) });
    result.push({ text: segment, id });
    start = index + segment.length;
    if (++count === 64) break;
  }
  if (start < text.length) result.push({ text: text.slice(start) });
  return result;
}
