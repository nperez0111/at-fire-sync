import { Renderer } from '@takumi-rs/core'
import { readFile, writeFile } from 'node:fs/promises'

// Recompose the homepage illustration for the much wider social preview.
const flight = await readFile('public/flight.svg', 'utf8')
const symbols = flight.match(/<defs>([\s\S]+?)<\/defs>/)?.[1]
if (!symbols?.includes('id="astronaut"')) throw new Error('Missing Night flight artwork')
const sky = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <defs>
    ${symbols}
    <radialGradient id="sky" cx="78%" cy="70%" r="72%">
      <stop stop-color="#374a96"/><stop offset="1" stop-color="#101733"/>
    </radialGradient>
    <linearGradient id="sea" x2="0" y2="1">
      <stop stop-color="#698ffc"/><stop offset="1" stop-color="#283e91"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#sky)"/>
  <g transform="rotate(-10 975 500)">
    <ellipse cx="975" cy="1060" rx="925" ry="625" fill="#728cff" opacity=".16"/>
    <ellipse cx="975" cy="1060" rx="925" ry="593" fill="#91abff" opacity=".3"/>
    <ellipse cx="975" cy="1060" rx="925" ry="576" fill="url(#sea)" stroke="#bbdaff" stroke-width="6"/>
    <path fill="#94b7ff" opacity=".58" d="M470 587l181-53 121-4-60 25 133 7-143 24-37 34-150 19ZM1010 509l130-6 164 54-150 36-79-27 56-17Z"/>
    <path stroke="#d3e6ff" stroke-linecap="round" stroke-width="9" d="M510 586l85-16m30-6 51-9m215-27h45m94 44 154 12"/>
  </g>
  <g fill="#b3c9ff">
    <circle cx="540" cy="115" r="4"/><circle cx="714" cy="170" r="3"/>
    <circle cx="1150" cy="218" r="4"/><circle cx="1060" cy="414" r="5"/>
    <circle cx="462" cy="539" r="3"/><circle cx="814" cy="60" r="4"/>
  </g>
  <g color="#ff985c"><use href="#spark" transform="translate(671 101) scale(1.7)"/><use href="#spark" transform="translate(1100 338) scale(1.6)"/></g>
  <g color="#b4caff"><use href="#spark" x="673" y="207"/><use href="#spark" x="1080" y="89"/><use href="#spark" x="620" y="476"/></g>
  <path d="M731 341 C405 561 896 475 1190 189 S1001 62 886 135" stroke="#afc7ff" stroke-width="2.5" stroke-dasharray="6 10" fill="none" opacity=".74"/>
  <use href="#astronaut" transform="translate(955 206) rotate(16) scale(1.33)"/>
  <use href="#fox" transform="translate(108 117) scale(.5)"/>
</svg>`

const text = (text, top, fontSize, color = '#f6f7ff', left = 74) => ({
  type: 'text',
  text,
  style: {
    position: 'absolute',
    top,
    left,
    fontSize,
    color,
    letterSpacing: '-0.04em',
    fontFamily: 'Allo Variable',
    fontWeight: 700,
  },
})
const size = { width: 1200, height: 630 }
const png = await new Renderer().render(
  {
    type: 'container',
    style: size,
    children: [
      { type: 'image', src: 'sky.svg', style: size },
      text('AT Fire Sync', 91, 38, '#f6f7ff', 156),
      text('One Firefox.', 196, 86),
      text('In your orbit.', 288, 86, '#ff985c'),
      text('Sync to your AT Protocol Space', 438, 32, '#c6d3ff'),
    ],
  },
  {
    ...size,
    fonts: [await readFile(new URL('./allo-social.ttf', import.meta.url))],
    images: [{ src: 'sky.svg', data: Buffer.from(sky) }],
  },
)
await writeFile('public/night-flight.png', png)
