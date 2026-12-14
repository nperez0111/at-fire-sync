import { handler } from '../http/handler.ts'

// Use the signed-in browser session, never the uid or email in Firefox's URL.
export default handler(() => new Response(null, { status: 303, headers: { location: '/pair' } }))
