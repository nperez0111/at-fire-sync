import { handler } from '../http/handler.ts'

export default handler(
  async ({ db }) => {
    await db.hasRecords()
    return { ok: true }
  },
  { lane: 'health' },
)
