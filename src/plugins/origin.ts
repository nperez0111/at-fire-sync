import { definePlugin } from 'nitro'
import { useRuntimeConfig } from 'nitro/runtime-config'
import { https } from '../core/validation.ts'

export default definePlugin(() => {
  if (import.meta.prerender) return
  if (!process.env.ORIGIN) throw new Error('Set ORIGIN to the public HTTPS origin of AT Fire Sync.')
  useRuntimeConfig().public.origin = https(process.env.ORIGIN)
})
