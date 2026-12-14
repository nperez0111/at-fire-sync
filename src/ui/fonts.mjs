import { readFile, writeFile } from 'node:fs/promises'
import { generateFontFace, getMetricsForFamily, readMetrics, readVariationWidths } from 'fontaine'

// Nitro serves this stylesheet directly, outside Vite's CSS transform pipeline.
// Generate it before the immutable public asset digest is computed.
const font = new URL('../../public/allo-latin.woff2', import.meta.url)
const metrics = await readMetrics(font)
const widths = await readVariationWidths(font, [{ wght: 400 }, { wght: 700 }])
if (!metrics || !widths) throw new Error('Cannot read Allo metrics')

const css = [await readFile(new URL('./site.css', import.meta.url), 'utf8')]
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
await writeFile(new URL('../../public/site.css', import.meta.url), css.join('\n'))
