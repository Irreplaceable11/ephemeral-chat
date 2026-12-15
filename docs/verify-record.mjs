// 仅用于固定测试向量。禁止将测试数据用于真实会话。
// node verify-record.mjs
import { readFile } from 'node:fs/promises'
import { webcrypto } from 'node:crypto'
import assert from 'node:assert/strict'
const { subtle } = webcrypto
const rows = JSON.parse(await readFile(new URL('./record-v2.json', import.meta.url), 'utf8'))
const hex = s => Buffer.from(s, 'hex')
const bytes = a => Buffer.from(a)
assert.equal(rows.length, 2)
let chain = Buffer.from(Array.from({length:32}, (_, i)=>i+32))
for (const [n,v] of rows.entries()) {
  assert.deepEqual(chain, hex(v.CK))
  const ck = await subtle.importKey('raw', chain, {name:'HMAC',hash:'SHA-256'},false,['sign'])
  const derive = async label => bytes(await subtle.sign('HMAC',ck,Uint8Array.of(label)))
  const mk = await derive(1)
  chain = await derive(2)
  assert.deepEqual(mk, hex(v.MK))
  assert.deepEqual(chain, hex(v.nextCK))
  const material = await subtle.importKey('raw',mk,'HKDF',false,['deriveBits'])
  const e = bytes(await subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt:hex(v.C),info:Buffer.from('room-v2/record')},material,352))
  assert.deepEqual(e.subarray(0,32),hex(v.key))
  assert.deepEqual(e.subarray(32),hex(v.nonce))
  const frame = hex(v.frame)
  assert.equal(frame.readUInt32BE(46),n)
  const aad = Buffer.concat([hex(v.C),Buffer.of(0),frame.subarray(0,50)])
  assert.deepEqual(aad,hex(v.AAD))
  const key = await subtle.importKey('raw',e.subarray(0,32),'AES-GCM',false,['encrypt','decrypt'])
  const params = {name:'AES-GCM',iv:e.subarray(32),additionalData:aad,tagLength:128}
  const ct = bytes(await subtle.encrypt(params,key,hex(v.plaintext)))
  assert.deepEqual(ct,hex(v.ciphertextTag))
  assert.deepEqual(ct,frame.subarray(50))
  assert.deepEqual(bytes(await subtle.decrypt(params,key,ct)),hex(v.plaintext))
  const altered = Buffer.from(ct)
  altered[altered.length-1] ^= 1
  await assert.rejects(subtle.decrypt(params,key,altered), {name:'OperationError'})
  const wrong = Buffer.from(aad)
  wrong[32] ^= 1
  await assert.rejects(subtle.decrypt({...params,additionalData:wrong},key,ct), {name:'OperationError'})
  console.log('PASS record',n,'HKDF, HMAC, AES-GCM, frame, tag and direction')
}
