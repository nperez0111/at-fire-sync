import { defineHandler } from 'nitro'

export default defineHandler(
  () =>
    new Response('0', {
      status: 405,
      headers: {
        Allow: 'GET, HEAD, POST, DELETE',
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json',
      },
    }),
)
