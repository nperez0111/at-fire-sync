import { handler } from '../http/handler.ts'

export default handler(
  ({ db }) => {
    db.hasRecords()
    return { ok: true }
  },
  { lane: 'health' },
)
