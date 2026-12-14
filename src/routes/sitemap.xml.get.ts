import { handler } from '../http/handler.ts'

export default handler(
  ({ origin }) =>
    new Response(
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/setup', '/privacy'].map((path) => `<url><loc>${origin}${path}</loc></url>`).join('')}</urlset>`,
      { headers: { 'content-type': 'application/xml' } },
    ),
)
