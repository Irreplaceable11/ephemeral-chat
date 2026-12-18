import type { MessageKey } from "./messages";
export type Kind = "file" | "image";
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
  | { type: "SEND_TEXT"; text: string }
  | { type: "OFFER_FILE"; file: File; kind: Kind }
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
  | { type: "LIMITS"; limits: import("./limits").Limits }
  | {
      type: "STATUS";
      phase: Phase;
      remainingMs: number;
      graceMs?: number;
    }
  | { type: "INVITE"; url: string }
  | { type: "SAFETY_CODE"; code: string }
  | { type: "CHECKING" | "REVALIDATED" }
  | { type: "TEXT"; id: string; text: string; mine: boolean }
  | { type: "SENT" | "RECEIVED"; id: string }
  | { type: "OFFER"; offer: Offer; mine: boolean }
  | { type: "PROGRESS"; id: string; bytes: number }
  | { type: "CANCELLED"; id: string; reason: MessageKey }
  | { type: "ATTACHMENT"; offer: Offer; blob?: Blob; mine: boolean }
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
