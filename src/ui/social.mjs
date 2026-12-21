import { Renderer } from '@takumi-rs/core'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

// Recompose the homepage illustration for the much wider social preview.
const flight = await readFile('public/flight.svg', 'utf8')
const symbols = flight.match(/<defs>([\s\S]+?)<\/defs>/)?.[1]
if (!symbols?.includes('id="astronaut"')) throw new Error('Missing Night flight artwork')
const backdrop = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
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
  <use href="#fox" transform="translate(108 117) scale(.5)"/>`

const flightScene = `${backdrop}
  <g fill="#b3c9ff">
    <circle cx="540" cy="115" r="4"/><circle cx="714" cy="170" r="3"/>
    <circle cx="1150" cy="218" r="4"/><circle cx="1060" cy="414" r="5"/>
    <circle cx="462" cy="539" r="3"/><circle cx="814" cy="60" r="4"/>
  </g>
  <g color="#ff985c"><use href="#spark" transform="translate(671 101) scale(1.7)"/><use href="#spark" transform="translate(1100 338) scale(1.6)"/></g>
  <g color="#b4caff"><use href="#spark" x="673" y="207"/><use href="#spark" x="1080" y="89"/><use href="#spark" x="620" y="476"/></g>
  <path d="M731 341 C405 561 896 475 1190 189 S1001 62 886 135" stroke="#afc7ff" stroke-width="2.5" stroke-dasharray="6 10" fill="none" opacity=".74"/>
  <use href="#astronaut" transform="translate(955 206) rotate(16) scale(1.33)"/>`
const sky = `${flightScene}</svg>`

// Two floating devices share the same Night Flight sky.
const deviceScene = `${backdrop}
  <defs>
    <linearGradient id="screen" x2="0" y2="1">
      <stop stop-color="#1b2754"/><stop offset="1" stop-color="#506bce"/>
    </linearGradient>
  </defs>
  <g fill="#b3c9ff">
    <circle cx="486" cy="142" r="4"/><circle cx="766" cy="69" r="3"/>
    <circle cx="1110" cy="177" r="4"/><circle cx="598" cy="409" r="4"/>
    <circle cx="462" cy="539" r="3"/><circle cx="1154" cy="386" r="3"/>
  </g>
  <g color="#ff985c"><use href="#spark" transform="translate(631 135) scale(1.7)"/><use href="#spark" transform="translate(1082 101) scale(1.4)"/></g>
  <g color="#b4caff"><use href="#spark" x="564" y="286"/><use href="#spark" x="960" y="60"/><use href="#spark" x="636" y="492"/></g>
  <path d="M744 262C266 706 1102 350 1218 42" stroke="#afc7ff" stroke-width="2.5" stroke-dasharray="6 10" fill="none" opacity=".74"/>
  <g transform="translate(838 282) rotate(-8)">
    <rect x="-188" y="-130" width="376" height="256" rx="22" fill="white" stroke="#302e4d" stroke-width="6"/>
    <rect x="-172" y="-114" width="344" height="224" rx="10" fill="url(#screen)"/>
    <g color="#b4caff"><use href="#spark" x="-106" y="-79"/><use href="#spark" x="126" y="-36"/></g>
    <use href="#spark" color="#ff985c" x="-130" y="64"/>
    <use href="#astronaut" transform="translate(24 -42) rotate(23) scale(.69)"/>
    <path d="M-219 121H219L194 148H-194Z" fill="#b3cef3" stroke="#302e4d" stroke-width="6" stroke-linejoin="round"/>
    <path d="M-40 124H40L31 133H-31Z" fill="#718ac3"/>
  </g>
  <g transform="translate(1042 350) rotate(11)">
    <rect x="-75" y="-135" width="150" height="270" rx="27" fill="white" stroke="#302e4d" stroke-width="6"/>
    <rect x="-62" y="-122" width="124" height="244" rx="17" fill="url(#screen)"/>
    <path d="M-15-107h30" stroke="#101733" stroke-width="9" stroke-linecap="round"/>
    <use href="#fox" transform="scale(.75)"/>
    <path d="M-20 108h40" stroke="white" stroke-width="5" stroke-linecap="round"/>
  </g>`
const guide = `${deviceScene}
  <g transform="translate(944 404)" stroke-linejoin="round">
    <circle r="57" fill="#ff7938" stroke="#302e4d" stroke-width="6"/>
    <path d="M-30-6A31 31 0 0 1 24-19M30 6A31 31 0 0 1-24 19" fill="none" stroke="white" stroke-width="9" stroke-linecap="round"/>
    <path d="M29-33v21H8ZM-29 33V12H-8Z" fill="white" stroke="white" stroke-width="5"/>
  </g>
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
const fonts = [await readFile(new URL('./allo-social.ttf', import.meta.url))]
async function card(name, artwork, lines) {
  const png = await new Renderer().render(
    {
      type: 'container',
      style: size,
      children: [
        { type: 'image', src: 'sky.svg', style: size },
        text('AT Fire Sync', 91, 38, '#f6f7ff', 156),
        ...lines,
      ],
    },
    {
      ...size,
      fonts,
      images: [{ src: 'sky.svg', data: Buffer.from(artwork) }],
    },
  )
  await writeFile(`public/${name}.png`, png)
}

await card('night-flight', sky, [
  text('One Firefox.', 196, 86),
  text('In your orbit.', 288, 86, '#ff985c'),
  text('Sync to your AT Protocol Space', 438, 32, '#c6d3ff'),
])
await card('setup-guide', guide, [
  text('Set up', 196, 86),
  text('Firefox Sync', 288, 86, '#ff985c'),
  text('Desktop\u2002·\u2002Android\u2002·\u2002iOS', 438, 36, '#c6d3ff'),
])
for (const platform of ['iOS', 'Android']) {
  await card(`setup-${platform.toLowerCase()}`, guide, [
    text('Set up', 172, 82),
    text('Firefox Sync', 260, 82, '#ff985c'),
    text(`on ${platform}`, 354, 72),
  ])
}

// Static mission badges only: no account details, keys or pairing codes.
await mkdir('public/og', { recursive: true })
async function page(name, scene, title, accent, subtitle, icon) {
  const position = scene === deviceScene ? '944 404' : '1072 310'
  const artwork = `${scene}
    <g transform="translate(${position})">
      <circle r="65" fill="#ff7938" stroke="#302e4d" stroke-width="6"/>
      <path d="${icon}" fill="none" stroke="white" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>
    </g>
  </svg>`
  await card(`og/${name}`, artwork, [
    text(title, 196, 80),
    text(accent, 288, 80, '#ff985c'),
    text(subtitle, 438, 32, '#c6d3ff'),
  ])
}

await page(
  'bookmarks',
  flightScene,
  'Firefox',
  'bookmarks',
  'Organize your library',
  'M-24 34V-34H24V34L0 16Z',
)
await page(
  'privacy',
  flightScene,
  'Privacy',
  'at a glance',
  'How Sync handles your data',
  'M0-37L31-25V-5Q31 22 0 38Q-31 22-31-5V-25ZM-14 0L-4 10L15-10',
)
await page(
  'zen',
  deviceScene,
  'Zen',
  'live tabs',
  'Explore your synced spaces',
  'M-34-27H34V27H-34ZM-34-10H34M-10-27V-10',
)
await page(
  'collections',
  flightScene,
  'Collection',
  'inspector',
  'Explore your Sync data',
  'M-32-24H32M-32 0H32M-32 24H32',
)
await page(
  'settings',
  deviceScene,
  'Sync',
  'overview',
  'Check your latest sync',
  'M-30 27V-4M0 27V-30M30 27V10',
)
await page(
  'account',
  flightScene,
  'Account',
  'settings',
  'Manage your Sync preferences',
  'M-33-19H-21M-3-19H33M-33 19H3M21 19H33M-21-19a9 9 0 1 0 18 0a9 9 0 1 0-18 0M3 19a9 9 0 1 0 18 0a9 9 0 1 0-18 0',
)
await page(
  'devices',
  deviceScene,
  'Your synced',
  'devices',
  'Review connected browsers',
  'M-34-25H12V-9M-34-25V15H-10M-38 25H-10M2-6H33V30H2ZM15 20H20',
)
await page(
  'recovery',
  flightScene,
  'Passkeys',
  '& recovery',
  'Manage your keys for Sync',
  'M0 0a20 20 0 1 0-8-8L-35 19V34H-20V24H-10V10Z M19-19h1',
)
await page(
  'reset',
  flightScene,
  'Reset',
  'Firefox Sync',
  'What gets erased when you reset',
  'M-33-30V-6H-9M-33-6A33 33 0 1 1-28 18',
)
await page(
  'delete',
  flightScene,
  'Delete your',
  'Sync account',
  'Review what to keep or erase',
  'M-33-21H33M-12-21V-33H12V-21M-25-21L-20 33H20L25-21M-8-6V17M8-6V17',
)
await page(
  'signin',
  flightScene,
  'Sign in to',
  'Firefox',
  'Use your Atmosphere account',
  'M4-34H30V34H4M-35 0H11M-6-17L11 0L-6 17',
)
await page(
  'connect',
  deviceScene,
  'Connect',
  'Firefox',
  'Unlock Sync in your browser',
  'M-25-4H25V33H-25ZM-16-4V-18A17 17 0 0 1 18-18M0 11V18',
)
await page(
  'pair',
  deviceScene,
  'Pair a phone',
  'or tablet',
  'Scan to set up mobile Sync',
  'M-34-14V-34H-14M14-34H34V-14M34 14V34H14M-14 34H-34V14M-13 0H13M0-13V13',
)
