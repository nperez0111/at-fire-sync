import { handler } from '../../http/handler.ts'

export default handler(
  () => new Response(null, { status: 303, headers: { location: '/settings/records' } }),
)
