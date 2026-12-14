import { handler } from '../http/handler.ts'

export default handler(({ db }) => {
  db.db.prepare('SELECT 1 FROM kv LIMIT 1').get()
  return { ok: true }
})
