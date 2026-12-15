import load, { Session } from './pkg/room_crypto.js'

export async function init(): Promise<void> {
  await load()
}

type Incoming = {
  frames: Uint8Array[]
  code?: string
  rs?: Uint8Array
  ready?: true
  message?: Uint8Array
}

export class Protocol {
  private readonly session: Session

  constructor(role: 'A' | 'B', roomId: Uint8Array, epoch: number, expiresAt: number, psk: Uint8Array) {
    if (!Number.isSafeInteger(epoch) || !Number.isSafeInteger(expiresAt) ||
        epoch <= 0 || expiresAt <= 0 || (role !== 'A' && role !== 'B')) {
      throw new Error('Invalid protocol context')
    }
    this.session = new Session(role === 'A' ? 0 : 1, roomId, BigInt(epoch), BigInt(expiresAt), psk)
  }

  private drain(): Uint8Array[] {
    const frames: Uint8Array[] = []
    for (let f = this.session.pop(); f; f = this.session.pop()) frames.push(f)
    return frames
  }

  start(): Uint8Array[] {
    this.session.start()
    return this.drain()
  }

  receive(frame: Uint8Array): Incoming {
    const message = this.session.receive(frame)
    const result: Incoming = { frames: this.drain() }
    const code = this.session.code()
    if (code) {
      const rs = this.session.resume()
      if (!rs) throw new Error('Missing resume key')
      result.code = code
      result.rs = rs
    }
    if (message[0] === 2) result.ready = true
    else if (message.length) result.message = message
    return result
  }

  ready(): Uint8Array {
    return this.session.ready()
  }

  seal(message: Uint8Array): Uint8Array {
    return this.session.seal(message)
  }

  free(): void {
    this.session.free()
  }
}
