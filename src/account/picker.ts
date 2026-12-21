import { getCookie, setCookie, type H3Event } from 'h3'
import { hash } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import type { Store } from '../core/store.ts'

export const pickerCookie = '__Host-picker'
export const pickerSlot = (selector: string) => keys.loginFlow('picker:' + selector)

// A selector alone never authorizes reading or removing another browser's picker.
export function currentPicker(event: H3Event) {
  const cookie = getCookie(event, pickerCookie)
  return cookie && hash(cookie)
}

export async function consumePicker(db: Store, event: H3Event) {
  const selector = currentPicker(event)
  return !!selector && !!(await db.consume(pickerSlot(selector)))
}

export function clearPickerCookie(event: H3Event) {
  setCookie(event, pickerCookie, '', {
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 0,
  })
}
