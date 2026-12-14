import { render } from '../http/protocol.ts'
import { login } from '../ui/site.tsx'
import { nativeRequest } from './native.ts'

export function nativeLogin(params: URLSearchParams) {
  nativeRequest(params)
  return render(login(undefined, Buffer.from(params.toString()).toString('base64url')))
}
