import { encode } from 'uqr'
import { text } from '../../../src/client/keys.js'

export type Mobile = {
  keys_jwk: string
  code_challenge: string
  state: string
  platform: 'android' | 'ios'
}

export function drawQR(canvas: HTMLCanvasElement, id: string, key: string) {
  const url = `${location.origin}/pair#channel_id=${id}&channel_key=${key}`
  const { data } = encode(url, { ecc: 'M', border: 4 })
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('Couldn’t draw the QR code. Check your browser settings.')
  // Keep each module on whole pixels and center the code in the canvas.
  const scale = Math.floor(canvas.width / data.length)
  const offset = Math.floor((canvas.width - scale * data.length) / 2)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = 'black'
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) ctx.fillRect(offset + x * scale, offset + y * scale, scale, scale)
    })
  })
}

export async function comparisonNumber(key: string, flow: Mobile) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    text.encode(JSON.stringify([key, flow.keys_jwk, flow.code_challenge, flow.state])),
  )
  return String(new DataView(bytes).getUint32(0) % 1000000).padStart(6, '0')
}
