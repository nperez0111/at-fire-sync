import * as v from 'valibot'

export class Failure extends Error {
  status: number
  constructor(status: number) {
    super(String(status))
    this.status = status
  }
}
export type AuthStage =
  | 'credential'
  | 'grant_lookup'
  | 'grant_validation'
  | 'code_lookup'
  | 'code_validation'
  | 'scheme'
  | 'hawk_validation'
  | 'hawk_replay'

export type OAuthGrantType = 'refresh_token' | 'fxa-credentials' | 'authorization_code' | 'unknown'

export class AuthFailure extends Failure {
  readonly stage: AuthStage
  grantType?: OAuthGrantType

  constructor(stage: AuthStage) {
    super(401)
    this.stage = stage
  }
}

export function checkAuth(value: unknown, stage: AuthStage): asserts value {
  if (!value) throw new AuthFailure(stage)
}

export class RecoveryKeyMismatch extends Failure {
  constructor() {
    super(409)
  }
}
export function check(value: unknown, status = 400): asserts value {
  if (!value) throw new Failure(status)
}
export function https(s: string) {
  check(/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(s) && new URL(s).origin === s)
  return s
}

export const json = v.pipe(v.string(), v.parseJson())

// Valibot object schemas also accept arrays. JSON maps and opaque payloads must not.
export const jsonObject = v.custom<Record<string, unknown>>(
  (value) => value !== null && typeof value === 'object' && !Array.isArray(value),
)

export function parse<T extends v.GenericSchema>(
  schema: T,
  value: unknown,
  status = 400,
): v.InferOutput<T> {
  const result = v.safeParse(schema, value, { abortEarly: true })
  check(result.success, status)
  return result.output
}
