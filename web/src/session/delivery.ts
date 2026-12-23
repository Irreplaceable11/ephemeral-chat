import type { Entry } from "./useRoom";
import type { Command } from "../shared";

// Only the chat entry owns the text. Trimming it also cancels its next attempt.
export const retryWindow = 120_000;
// Merge concurrent texts by Lamport time, with the creator first on ties.
// Files and reconnection notices do not advance the text clock.
export function incomingIndex(
  entries: Entry[],
  order: number,
  creator: boolean,
) {
  let index = entries.length;
  for (let i = entries.length - 1; i >= 0; i--) {
    const row = entries[i];
    if (row.order === undefined) continue;
    if (row.order < order || (row.order === order && creator)) break;
    index = i;
  }
  return index;
}
export type Delivery = {
  until: number;
  deadline: number;
  attempted: boolean;
};

export function interrupted(entry: Entry, retry: boolean) {
  if (!entry.delivery) return;
  if (retry) entry.status = "queued";
  else abandon(entry);
}

export function abandon(entry: Entry) {
  entry.status = entry.delivery?.attempted ? "unknown" : "notSent";
  entry.delivery = undefined;
}

export function flushTexts(
  entries: Entry[],
  now: number,
  wall: number,
  ready: boolean,
  post: (message: Extract<Command, { type: "SEND_TEXT" }>) => void,
) {
  // Bound outstanding frames as well as bursts after a reconnect. Even a
  // heavily escaped text record fits in 48 KiB; the relay queue is 512 KiB.
  let slots = 8;
  let pending = false;
  for (const item of entries) {
    const d = item.delivery;
    if (!d) continue;
    if (now >= d.deadline || wall >= d.until) {
      abandon(item);
      continue;
    }
    pending = true;
    if (item.status !== "queued") slots--;
  }
  if (pending && ready) {
    let batch = Math.min(4, slots);
    for (const item of entries) {
      if (batch <= 0) break;
      const d = item.delivery;
      if (!d || item.status !== "queued" || item.text === undefined) continue;
      d.attempted = true;
      item.status = "sending";
      post({
        type: "SEND_TEXT",
        id: item.id,
        text: item.text,
        order: item.order,
        until: d.until,
      });
      batch--;
    }
  }
  return pending;
}
