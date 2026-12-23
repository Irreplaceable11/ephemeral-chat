import type { MessageKey } from "./messages";
export const directPromptMs = 30_000;
export type Kind = "file" | "image";
export type DirectConfig = {
  fileMiB: number;
  imageMiB: number;
  timeout: number;
  stun: string[];
};
export type DirectState =
  "relay" | "requesting" | "incoming" | "connecting" | "direct";
export type Signal = { p2p: string; id: string; value: string };
export interface Offer {
  id: string;
  name: string;
  mime: string;
  size: number;
  chunks: number;
  kind: Kind;
}
export type Command =
  | { type: "CREATE" | "DESTROY" | "CHECK_SESSION" | "NETWORK_HINT" }
  | { type: "JOIN"; invite: string; secret: string }
  | { type: "VISIBILITY"; hidden: boolean }
  | {
      type: "SEND_TEXT";
      id: string;
      text: string;
      until: number;
      order: number;
    }
  | { type: "OFFER_FILE"; file: File; kind: Kind; direct?: string }
  | { type: "SIGNAL"; signal: Signal }
  | { type: "FRAME"; id: string; data: ArrayBuffer }
  | { type: "DRAIN"; id: string }
  | { type: "DECIDE_FILE"; id: string; accept: boolean }
  | { type: "CANCEL_FILE"; id: string };
export type Phase =
  | "connecting"
  | "waiting"
  | "busy"
  | "retry"
  | "handshake"
  | "active"
  | "offline";
export type RoomEvent =
  | { type: "CAPABILITY"; config: DirectConfig; host: boolean }
  | { type: "SIGNAL"; signal: Signal }
  | { type: "FRAME"; id: string; data: ArrayBuffer }
  | { type: "CONSUMED"; id: string }
  | { type: "LIMITS"; limits: import("./limits").Limits }
  | {
      type: "STATUS";
      phase: Phase;
      remainingMs: number;
      graceMs?: number;
      textRetry: boolean;
      textOrder: boolean;
    }
  | { type: "INVITE"; url: string }
  | { type: "SAFETY_CODE"; code: string }
  | { type: "CHECKING" | "REVALIDATED" }
  | { type: "TEXT"; id: string; text: string; order?: number }
  | { type: "SENT" | "RECEIVED" | "UNSENT"; id: string }
  | { type: "OFFER"; offer: Offer; mine: boolean; direct?: boolean }
  | { type: "TRANSFER_STARTED"; id: string }
  | { type: "PROGRESS"; id: string; bytes: number }
  | { type: "CANCELLED"; id: string; reason: MessageKey }
  | {
      type: "ATTACHMENT";
      offer: Offer;
      blob?: Blob;
      mine: boolean;
      direct?: boolean;
    }
  | { type: "ERROR"; message: MessageKey }
  | {
      type: "ENDED";
      reason:
        | "manual"
        | "ttl"
        | "disconnect"
        | "limited"
        | "configuration"
        | "protocol"
        | "gone"
        | "unsupported"
        | "local";
    };
export interface Meta {
  sessionId: string;
  requestId: string;
  epoch: number;
}
export type Request = Command & Meta;
export type Response = RoomEvent & Meta;
