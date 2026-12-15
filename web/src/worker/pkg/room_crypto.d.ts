/* tslint:disable */
/* eslint-disable */

export class Session {
    free(): void;
    [Symbol.dispose](): void;
    code(): string | undefined;
    constructor(dir: number, room: Uint8Array, epoch: bigint, expires: bigint, psk: Uint8Array);
    pop(): Uint8Array | undefined;
    ready(): Uint8Array;
    receive(frame: Uint8Array): Uint8Array;
    resume(): Uint8Array | undefined;
    seal(msg: Uint8Array): Uint8Array;
    start(): void;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_session_free: (a: number, b: number) => void;
    readonly session_code: (a: number, b: number) => void;
    readonly session_new: (a: number, b: number, c: number, d: number, e: bigint, f: bigint, g: number, h: number) => void;
    readonly session_pop: (a: number, b: number) => void;
    readonly session_ready: (a: number, b: number) => void;
    readonly session_receive: (a: number, b: number, c: number, d: number) => void;
    readonly session_resume: (a: number, b: number) => void;
    readonly session_seal: (a: number, b: number, c: number, d: number) => void;
    readonly session_start: (a: number, b: number) => void;
    readonly __wbindgen_export: (a: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export3: (a: number, b: number) => number;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
