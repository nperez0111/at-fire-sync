import { Renderer } from '@takumi-rs/core'
import { readFile, writeFile } from 'node:fs/promises'

const text = (text, fontSize, color = '#112f30') => ({
  type: 'text',
  text,
  style: { fontSize, color, fontFamily: 'Space Grotesk', fontWeight: 700 },
})
const art = 'flight.svg'
const png = await new Renderer().render(
  {
    type: 'container',
    style: {
      width: 1200,
      height: 630,
      backgroundColor: '#faf9f2',
      display: 'flex',
      alignItems: 'center',
      paddingLeft: 70,
    },
    children: [
      {
        type: 'container',
        style: { display: 'flex', flexDirection: 'column', width: 550 },
        children: [
          text('AT Fire Sync', 36, '#006b63'),
          { type: 'container', style: { height: 55 } },
          text('Your Firefox.', 85),
          text('Your Space.', 85, '#006b63'),
          { type: 'container', style: { height: 35 } },
          text('Sync on desktop and mobile', 29),
        ],
      },
      { type: 'image', src: art, style: { width: 560, height: 473 } },
    ],
  },
  {
    width: 1200,
    height: 630,
    fonts: [await readFile('public/space.ttf')],
    images: [{ src: art, data: await readFile('public/' + art) }],
  },
)
await writeFile('public/social.png', png)
