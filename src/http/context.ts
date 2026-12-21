import type { NodeOAuthClient } from '@atproto/oauth-client-node'
import type { Store } from '../core/store.ts'
import type { IncomingMessage } from 'node:http'
import type { Service } from '../app/service.ts'
import type { ProtocolReply } from './protocol.ts'
export type Context = {
  timings?: Partial<
    Record<
      | 'restore'
      | 'data'
      | 'render'
      | 'space'
      | 'queue'
      | 'snapshot'
      | 'publish'
      | 'auth'
      | 'diagnostics',
      number
    >
  >
  req: Pick<IncomingMessage, 'headers' | 'method' | 'url'> & { signal?: AbortSignal }
  res: Reply
  db: Store
  origin: string
  url: URL
  body: string
  did?: string
  browser?: string
  oauth: NodeOAuthClient
}

export interface Reply {
  statusCode: number
  readonly headersSent: boolean
  setHeader(name: string, value: string | number): unknown
  writeHead(status: number, headers: Record<string, string>): unknown
  end(body?: string): unknown
}

export type RequestContext = Context & Service & { res: ProtocolReply }
