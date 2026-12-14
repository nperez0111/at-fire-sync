import { handler } from '../http/handler.ts'

export default handler(
  ({ db }) => {
    db.health()
    return { ok: true }
  },
  { lane: 'health' },
)
