import { handler } from '../http/handler.ts'

export default handler(
  ({ origin }) => new Response(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`),
)
