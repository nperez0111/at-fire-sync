import { Renderer } from '@takumi-rs/core'
import { readFile, writeFile } from 'node:fs/promises'

const text = (text, fontSize, color = '#f6f7ff') => ({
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
      backgroundColor: '#101733',
      display: 'flex',
      alignItems: 'center',
      paddingLeft: 70,
    },
    children: [
      {
        type: 'container',
        style: { display: 'flex', flexDirection: 'column', width: 475 },
        children: [
          text('AT Fire Sync', 36, '#adbfff'),
          { type: 'container', style: { height: 55 } },
          text('One Firefox.', 68),
          text('In your orbit.', 68, '#ff985c'),
          { type: 'container', style: { height: 35 } },
          text('Sync to your AT Protocol Space', 28),
        ],
      },
      { type: 'image', src: art, style: { width: 600, height: 272 } },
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
