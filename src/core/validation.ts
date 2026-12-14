export class Failure extends Error {
  status: number
  constructor(status: number) {
    super(String(status))
    this.status = status
  }
}
export function check(value: unknown, status = 400): asserts value {
  if (!value) throw new Failure(status)
}
export function https(s: string) {
  check(/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(s) && new URL(s).origin === s)
  return s
}
