// Node >=22.18, run after build.sh. Use the browser bindings with local WASM bytes.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import load from '../web/src/worker/pkg/room_crypto.js'
import { Protocol, init } from '../web/src/worker/protocol.ts'

const path = new URL('../web/src/worker/pkg/room_crypto_bg.wasm', import.meta.url)
await load({module_or_path: await readFile(path)})
await init()
const room = crypto.getRandomValues(new Uint8Array(16))
const psk = crypto.getRandomValues(new Uint8Array(32))
const a = new Protocol('A', room, 1, 100, psk)
const b = new Protocol('B', room, 1, 100, psk)
try {
  const [first] = a.start()
  assert.deepEqual(b.start(), [])
  const { frames: [second, b0] } = b.receive(first)
  assert.deepEqual(a.receive(second), {frames: []})
  const { frames: [s, confirm] } = a.receive(b0)
  assert.deepEqual(b.receive(s), {frames: []})
  const peer = b.receive(confirm)
  const local = a.receive(peer.frames[0])
  assert.equal(peer.code.length, 39)
  assert.equal(local.code, peer.code)
  assert.equal(peer.rs.length, 32)
  assert.deepEqual(local.rs, peer.rs)
  const aReady = a.ready()
  const bReady = b.ready()
  assert.equal(a.receive(bReady).ready, true)
  assert.equal(b.receive(aReady).ready, true)
  const message = new TextEncoder().encode('\x03{"text":"hello"}')
  const frame = a.seal(message)
  assert.deepEqual(b.receive(frame).message, message)
  assert.throws(() => b.receive(frame))
} finally {
  a.free()
  b.free()
}

// Deterministic inputs are confined to this Node test. The production module
// has no switch or parameter for overriding its random number generator.
const fixture = JSON.parse(await readFile(new URL('./reference.json', import.meta.url), 'utf8'))
const fixedRoom = new Uint8Array(16)
const fixedPsk = new Uint8Array(32)
let index = 0
crypto.getRandomValues = (bytes) => {
  assert.equal(bytes.byteLength, 32)
  return bytes.fill(++index)
}
try {
  const left = new Protocol('A', fixedRoom, 1, 100, fixedPsk)
  const right = new Protocol('B', fixedRoom, 1, 100, fixedPsk)
  const [first] = left.start()
  right.start()
  const { frames: [second, b0] } = right.receive(first)
  left.receive(second)
  const { frames: [s, confirm] } = left.receive(b0)
  right.receive(s)
  const { frames: [reply] } = right.receive(confirm)
  const { code, rs } = left.receive(reply)
  assert.equal(code, fixture.code)
  assert.equal(Buffer.from(rs).toString('hex'), fixture.rs)
  const frames = [first, second, b0, s, confirm, reply, left.ready()]
  assert.deepEqual(frames.map(f => Buffer.from(f).toString('hex')), fixture.frames)
  left.free()
  right.free()
} finally {
  delete crypto.getRandomValues
}
