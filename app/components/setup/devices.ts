type Mobile = 'ios' | 'android'
export type Platform = 'configure' | Mobile

export const ios = mobileDevice('ios', 'iPhone / iPad')
export const android = mobileDevice('android', 'Android')
export const devices = [
  { id: 'configure', label: 'Desktop', href: '/setup' },
  ios,
  android,
] as const

export function stepId(platform: Platform, step: 'signin' | 'check'): string {
  return platform === 'configure' ? step : `${platform}-${step}`
}

function mobileDevice(id: Mobile, label: string) {
  const href = `/setup/${id}`
  return {
    id,
    label,
    href,
    signIn: `${href}#${stepId(id, 'signin')}`,
    check: `${href}#${stepId(id, 'check')}`,
  }
}
