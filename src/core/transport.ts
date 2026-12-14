import { createSafeFetch } from '@atproto-labs/fetch-node'

// HTTPS on port 443 only. The dispatcher checks all DNS answers at connection
// time, including IPv4-mapped IPv6 addresses. IP literals bypass DNS, so deny them.
const outbound = createSafeFetch({
  allowIpHost: false,
  timeout: 10_000,
  responseMaxSize: 1_000_000,
})

// Never replay a DPoP proof, token request or sync payload to a redirect target.
export const secureFetch: typeof fetch = (input, init) =>
  outbound(input, { ...init, redirect: 'error' })
