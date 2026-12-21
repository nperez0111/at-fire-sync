import { writeFile } from 'node:fs/promises'
import { generateFontFace, getMetricsForFamily, readMetrics, readVariationWidths } from 'fontaine'

// Nuxt bundles these local fallback faces alongside the Allo face in base.css.
const font = new URL('../../public/allo-latin.woff2', import.meta.url)
const metrics = await readMetrics(font)
const widths = await readVariationWidths(font, [{ wght: 400 }, { wght: 700 }])
if (!metrics || !widths) throw new Error('Cannot read Allo metrics')

const css = []
for (const family of ['Liberation Sans', 'Roboto', 'Arial', 'Segoe UI']) {
  const local = await getMetricsForFamily(family)
  if (!local) throw new Error(`Missing fallback metrics for ${family}`)
  for (const [index, weight] of ['100 549', '550 900'].entries()) {
    css.push(
      generateFontFace(
        { ...metrics, xWidthAvg: metrics.xWidthAvg * widths[index] },
        {
          name: 'Allo fallback',
          font: family,
          metrics: local,
          bold: index === 1,
          'font-weight': weight,
        },
      ),
    )
  }
}
await writeFile(
  new URL('../../app/assets/css/fallback.generated.css', import.meta.url),
  css.join('\n'),
)
