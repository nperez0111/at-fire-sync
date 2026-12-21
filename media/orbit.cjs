// Run via media/render.sh. A PNG path and frame times produce a contact sheet.
const { createCanvas, loadImage, Path2D } = require('@napi-rs/canvas')
const { readFileSync, writeFileSync } = require('node:fs')
const { once } = require('node:events')
const { spawn } = require('node:child_process')
const font = require('fontkit').openSync('public/allo-latin.woff2')
const launch = process.env.AT_FIRE_FILM === 'launch' ? require('./launch.cjs') : null
const W = 1080,
  H = 1920,
  FPS = 30,
  seconds = launch ? launch.cuts.at(-1) : 26
const canvas = createCanvas(W, H),
  c = canvas.getContext('2d')
const ink = '#292746',
  white = '#f6f7ff',
  orange = '#ff985c',
  ice = '#b9ccff'
const tau = Math.PI * 2,
  sin = Math.sin,
  cos = Math.cos
const clamp = (x) => Math.max(0, Math.min(x, 1))
const ease = (x) => 1 - (1 - clamp(x)) ** 4
const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x))
const pop = (x) => 1 + 2.35 * (clamp(x) - 1) ** 3 + 1.35 * (clamp(x) - 1) ** 2
const art = {}
async function sprites() {
  const read = (name) => readFileSync(`public/${name}.svg`, 'utf8')
  const flight = read('flight'),
    sat = read('satellite')
  const defs = [flight, sat].map((s) => s.split('<defs>')[1].split('</defs>')[0]).join('')
  async function add(name, w, h, body = `<use href="#${name}"/>`) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w * 4}" height="${h * 4}" viewBox="${-w / 2} ${-h / 2} ${w} ${h}" stroke-linejoin="round" stroke-linecap="round"><defs>${defs}</defs>${body}</svg>`
    art[name] = {
      w,
      h,
      img: await loadImage(Buffer.from(svg.replaceAll(' href=', ' xlink:href='))),
    }
  }
  await add('pilot', 380, 300, '<use href="#astronaut" x="60" y="-56"/>')
  await add('mark', 172, 172, read('mark').split('>').slice(1, -2).join('>') + '>')
  await add('fox', 140, 132)
  await add('phone', 210, 356)
  await add('tab', 166, 144)
  await add(
    'relay',
    390,
    270,
    sat.slice(sat.indexOf('<g id="relay"'), sat.indexOf('<g id="packet"')).trim().slice(0, -4),
  )
  const badges = sat.split('<use href="#badge"/>').slice(1)
  for (const [i, name] of ['bookmark', 'key', 'clock'].entries())
    await add(name, 94, 94, '<use href="#badge"/>' + badges[i].split('</g>')[0])
  await add('gold', 66, 48, badges[1].split('</g>')[0].replace('rotate(-42)', 'rotate(0)'))
  if (launch) {
    art.Kipclip = { w: 180, h: 180, img: await loadImage('public/share/kipclip.png') }
    const semble = read('share/semble').replace(
      'width="32" height="43"',
      'width="256" height="344"',
    )
    art.Semble = { w: 32, h: 43, img: await loadImage(Buffer.from(semble)) }
  }
}
function group(x, y, s, r, draw) {
  if (s <= 0) return
  c.save()
  c.translate(x, y)
  c.rotate(r)
  c.scale(s, s)
  draw()
  c.restore()
}
function sprite(name, x, y, width, r = 0) {
  const { img, w, h } = art[name]
  group(x, y, width / w, r, () => c.drawImage(img, -w / 2, -h / 2, w, h))
}
function paint(path, fill, stroke, lw) {
  if (fill) {
    c.fillStyle = fill
    c.fill(path)
  }
  if (stroke) {
    c.lineWidth = lw
    c.strokeStyle = stroke
    c.stroke(path)
  }
}
function circle(x, y, r, fill, stroke, lw) {
  const p = new Path2D()
  p.arc(x, y, r, 0, tau)
  paint(p, fill, stroke, lw)
}
function box(x, y, w, h, r, fill, stroke, lw) {
  const p = new Path2D()
  p.roundRect(x, y, w, h, r)
  paint(p, fill, stroke, lw)
}
function path(d, ...args) {
  paint(new Path2D(d), ...args)
}
const cache = new Map()
function type(str, x, y, size, color = white, width = 860, weight = 810) {
  const id = str + weight
  if (!cache.has(id)) {
    const run = font.getVariation({ wght: weight }).layout(str)
    let advance = 0
    const letters = run.glyphs.map((g, i) => {
      const { xAdvance, xOffset, yOffset } = run.positions[i]
      const item = [new Path2D(g.path.toSVG()), advance + xOffset, yOffset]
      advance += xAdvance - font.unitsPerEm * 0.037
      return item
    })
    cache.set(id, { advance, letters })
  }
  const { advance, letters } = cache.get(id)
  group(x, y, Math.min(size / font.unitsPerEm, width / advance), 0, () => {
    c.scale(1, -1)
    c.fillStyle = color
    for (const [glyph, left, up] of letters) {
      c.save()
      c.translate(left - advance / 2, up)
      c.fill(glyph)
      c.restore()
    }
  })
}
let seed = 54
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const stars = Array.from({ length: 178 }, () => [rand() * W, rand() * H, rand(), rand() * tau])
const sky = createCanvas(W, H),
  bg = sky.getContext('2d')
const glow = bg.createRadialGradient(550, 1220, 30, 550, 1220, 1120)
glow.addColorStop(0, '#394d9a')
glow.addColorStop(0.52, '#202e63')
glow.addColorStop(1, '#101733')
bg.fillStyle = glow
bg.fillRect(0, 0, W, H)
function spark(x, y, r, color) {
  group(x, y, r / 12, 0, () => path('M0-12Q2-2 10 0Q2 2 0 12Q-2 2-10 0Q-2-2 0-12', color))
}
const cuts = launch?.cuts ?? [0, 4, 7.5, 11.5, 14.5, 18.5, 22, seconds]
function space(t) {
  c.drawImage(sky, 0, 0)
  let drift = t * 15
  for (const k of cuts.slice(1, -1)) drift += 210 * smooth((t - k + 0.35) / 0.8)
  for (const [x, y, z, a] of stars) {
    const yy = (y + drift * (0.2 + z) + H) % H
    c.globalAlpha = (0.55 + 0.28 * sin(a + 2 * t)) * (yy < 800 && x > 100 && x < 970 ? 0.4 : 1)
    if (z > 0.91) spark(x, yy, 10 + 8 * sin(a + t), a < 3 ? orange : ice)
    else circle(x, yy, 1 + 2.9 * z, ice)
  }
  c.globalAlpha = 1
  // Rotating horizon with the same continents and cloud shapes as flight.svg.
  group(540, 3200 + 42 * sin(t * 0.9), 1, 0.16 * sin(t * 0.7), () => {
    circle(0, 0, 1580, '#4057ab55')
    circle(0, 0, 1530, '#5d7ee498')
    circle(0, 0, 1500, '#425cc0', '#b6d6ff', 10)
    c.beginPath()
    c.arc(0, 0, 1495, 0, tau)
    c.clip()
    c.rotate(0.3 * sin(t * 0.34))
    group(-1100, -2130, 2.2, 0, () => paint(land, '#6088f7'))
    group(-1100, -2130, 2.2, 0, () => paint(cloud, null, '#b2d6ff', 8))
  })
}
const earth = readFileSync('public/flight.svg', 'utf8').split('<g clip-path')[1].split('</g>')[0]
const [land, cloud] = Array.from(earth.matchAll(/ d="([^"]+)"/g), (m) => new Path2D(m[1]))
function orbit(t, r = 514, tilt = -0.38) {
  group(0, 0, 1, tilt, () => {
    const p = new Path2D()
    p.ellipse(0, 0, r, 185, 0, 0, tau)
    c.setLineDash([6, 18])
    c.lineDashOffset = -60 * t
    paint(p, null, '#adc7ffad', 4)
    c.setLineDash([])
    for (let i = 0; i < 2; i++) {
      const a = t * 1.4 + i * Math.PI
      circle(r * cos(a), 185 * sin(a), 14, i ? orange : white)
    }
  })
}
function folder(u) {
  group(0, 30, 1, -0.09 + 0.04 * sin(u * 2), () => {
    path('M-283 133V-155Q-283-201-240-201H-95L-37-141H240Q283-141 283-98V133Z', '#f35c25', ink, 12)
    for (const [i, name] of ['tab', 'bookmark', 'clock'].entries()) {
      const p = pop((u - 0.35 - i * 0.2) / 0.7)
      sprite(
        name,
        (i - 1) * 181,
        -36 - 152 * p + 12 * sin(2 * u + i * 2),
        i ? 162 : 211,
        0.23 * (i - 1),
      )
    }
    path(
      'M-281 171L-319-42Q-322-83-277-83H277Q322-83 319-42L281 171Q273 220 225 220H-225Q-273 220-281 171Z',
      '#ff9544',
      ink,
      12,
    )
    sprite('mark', 0, 65, 215)
  })
}
function lock(u) {
  const lift = 115 * (1 - smooth((u - 0.25) / 0.28))
  group(0, 18 + lift * 0.35, 1, -0.1 + 0.05 * sin(u * 2), () => {
    group(0, -lift, 1, 0, () => {
      const d = 'M-121-20V-131A121 121 0 0 1 121-131V-20'
      path(d, null, ink, 88)
      path(d, null, '#b7d5ff', 64)
      path('M-134-113V-133Q-134-209-64-249', null, white, 13)
    })
    box(-216, -80, 432, 326, 62, '#ed5f29', ink, 12)
    box(-216, -94, 432, 308, 62, '#ff9945', ink, 12)
    circle(0, 32, 49, ink)
    path('M-18 50H18L30 130H-30Z', ink)
  })
  if (u > 0.47 && u < 1.17) {
    const p = (u - 0.47) / 0.7
    for (let i = 0; i < 10; i++)
      spark(
        (250 + p * 180) * cos((i * tau) / 10),
        (250 + p * 180) * sin((i * tau) / 10),
        32 * sin(p * 3.14),
        white,
      )
  }
}
function laptop(u) {
  group(0, 0, 1, 0.05 * sin(2 * u), () => {
    box(-316, -226, 632, 425, 42, white, ink, 13)
    box(-287, -196, 574, 363, 20, '#1b2956', ink, 10)
    path('M-391 186H391Q372 258 306 258H-306Q-372 258-391 186Z', '#b3cffd', ink, 13)
    box(-62, 190, 124, 23, 11, '#677cbc')
    sprite('fox', 0, -7, 238 * pop(u / 0.64))
    for (const side of [-1, 1]) {
      group(side * (194 + 12 * sin(u * 4)), -14, ease(u / 0.53), 0, () => {
        c.scale(side, 1)
        path('M-32-53L32 0L-32 53', null, orange, 24)
      })
    }
  })
}
function illustration(i, t, u) {
  const wave = sin(t * 2)
  orbit(t, 524, -0.34 + 0.16 * sin(t * 1.74))
  spark(-369, -273 + 21 * wave, 34, orange)
  spark(349, 247 - 21 * wave, 28, ice)
  switch (i) {
    case 0:
      sprite('pilot', -66, -95 + 23 * wave, 652, 0.18 + 0.12 * wave)
      sprite('phone', 341, -144 - 25 * wave, 178, 0.2 + 0.1 * wave)
      for (const [j, n] of ['tab', 'bookmark', 'key', 'clock'].entries())
        sprite(
          n,
          (j - 1.5) * 179,
          297 + 16 * sin(t * 3 + j),
          145 * pop((u - 0.46 - 0.14 * j) / 0.55),
          0.14 * sin(j + t * 2),
        )
      if (u > 1.45 && u < 3) {
        const q = smooth((u - 1.45) / 1.55)
        sprite(
          'tab',
          -269 + 610 * q,
          297 - 442 * q + 143 * sin(q * Math.PI),
          160 * ease(5 * q) * ease(5 - 5 * q),
          0.2 - 0.34 * sin(tau * q),
        )
      }
      break
    case 1:
      sprite('relay', 165, -219, 416, -0.17 + 0.12 * wave)
      sprite('mark', -74, 52, 448, -0.16 + 0.1 * wave)
      group(122, 161, pop((u - 0.3) / 0.6), 0.12, () => {
        circle(0, 0, 123, orange, ink, 10)
        type('@', 0, 57, 195, ink, 185)
      })
      break
    case 2:
      folder(u)
      break
    case 3:
      lock(u)
      break
    case 4:
      group(0, -48, 1, -0.68 + 0.12 * wave, () => sprite('gold', 0, 0, 678))
      break
    case 5:
      laptop(u)
      break
    case 6:
      sprite('pilot', -53, -44 + 12 * wave, 725, 0.26 + 0.1 * wave)
      sprite('tab', 350, -183 - 28 * wave, 150, 0.27)
      sprite('bookmark', -342, 178 + 12 * wave, 153, -0.2)
  }
}
// Baselines, not box centers; preserve descender clearance for the variable face.
const titles = [
  [
    ['Firefox Sync', 504, 161],
    ['across devices.', 652, 127, orange],
  ],
  [
    ['With your', 386, 106],
    ['Atmosphere', 540, 165, orange],
    ['account.', 687, 148],
  ],
  [
    ['Stored in your', 450, 114],
    ['personal', 590, 150, orange],
    ['Space.', 753, 177, orange],
  ],
  [
    ['End-to-end', 485, 165],
    ['encrypted.', 652, 162, orange],
  ],
  [
    ['Only your', 410, 118],
    ['Sync key', 576, 180, orange],
    ['unlocks your data.', 706, 102],
  ],
  [
    ['Open source.', 487, 154, orange],
    ['Run it yourself.', 644, 132],
  ],
  [
    ['AT Fire Sync', 407, 158],
    ['Set up Firefox', 559, 115, orange],
  ],
]
function frame(t) {
  c.lineCap = c.lineJoin = 'round'
  space(t)
  const i = cuts.findLastIndex((k) => t >= k),
    u = t - cuts[i],
    left = cuts[i + 1] - t
  const out = i === 6 ? 0 : 1 - smooth(left / 0.27)
  const copy = launch?.titles ?? titles
  if (i < 6) {
    sprite('fox', 364, 207, 88)
    type('AT Fire Sync', 586, 231, 61, white, 319, 765)
  }
  copy[i].forEach(([text, y, size, color], j) => {
    const p = ease((u + (i === 0 ? 0.34 : 0) - 0.12 * j) / 0.54)
    c.globalAlpha = p * (1 - out)
    const slide = i === 1 || i === 5
    const x = slide ? (j % 2 ? 1 : -1) * 275 * (1 - p) : 0
    const punch = i === 3 || i === 4 ? 0.45 : 0.09
    group(
      529 + x,
      y + (slide ? 0 : (1 - p) * 96) - out * 62,
      1 - punch * (1 - p) + 0.022 * smooth(u / 3),
      0,
      () => {
        type(text, 0, 0, size, color, 875)
      },
    )
    c.globalAlpha = 1
  })
  const p = pop((u + (i === 0 ? 0.34 : 0.045)) / 0.69)
  c.globalAlpha = 1 - out
  group(
    531 + (1 - p) * 237 - 190 * out,
    (i === 6 ? 997 : 1138) + 21 * sin(t * 2.35),
    p * (1 - 0.45 * out),
    0.48 * (1 - p) - out * 0.37,
    () =>
      launch
        ? launch.draw(i, t, u, {
            c,
            group,
            sprite,
            type,
            box,
            circle,
            path,
            orbit,
            spark,
            smooth,
            ease,
            pop,
            white,
            orange,
            ink,
            ice,
          })
        : illustration(i, t, u),
  )
  c.globalAlpha = 1
  if (!launch && i === 4) {
    c.globalAlpha = ease((u - 0.7) / 0.5) * (1 - out)
    type('Save it in your password manager.', 530, 1518, 56, white, 874, 660)
    c.globalAlpha = 1
  }
  if (i === 6) {
    group(530, 1485, pop((u - 0.32) / 0.64), 0, () => {
      box(-467, -72, 934, 147, 74, orange)
      type('at-fire-sync.nickthesick.com', 0, 23, 70, '#101733', 852, 800)
    })
  }
  // A low orbit passes in front of the lens at the chapter changes.
  for (const k of [cuts[2], cuts[5], cuts[6]]) {
    if (Math.abs(t - k) > 0.4) continue
    group(540, 960, 1, -0.32, () => {
      const y = -(t - k) * 3700 - 85
      for (const [offset, color] of [
        [0, '#ff702f'],
        [83, orange],
        [158, '#ffe7c0'],
      ]) {
        box(-1800, y + offset, 3600, offset === 158 ? 27 : 90, 0, color)
      }
      spark((t - k) * 2150, y + 88, 164, '#fffaed')
    })
  }
}
async function main() {
  await sprites()
  const [file, ...times] = process.argv.slice(2)
  if (file) {
    const sheet = createCanvas(270 * Math.min(times.length, 4), 480 * Math.ceil(times.length / 4))
    times.forEach((v, i) => {
      frame(Number(v))
      sheet.getContext('2d').drawImage(canvas, (i % 4) * 270, Math.floor(i / 4) * 480, 270, 480)
    })
    writeFileSync(file, sheet.toBuffer('image/png'))
    return
  }
  const ff = spawn(
    process.env.FFMPEG || 'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${W}x${H}`,
      '-r',
      String(FPS),
      '-i',
      'pipe:0',
      '-an',
      '-vf',
      'scale=out_color_matrix=bt709,format=yuv420p',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '16',
      '-movflags',
      '+faststart',
      launch ? 'media/at-fire-sync-launch-silent.mp4' : 'media/at-fire-sync-silent.mp4',
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  )
  const done = once(ff, 'close')
  for (let n = 0; n < seconds * FPS; n++) {
    frame(n / FPS)
    if (!ff.stdin.write(canvas.data())) await once(ff.stdin, 'drain')
  }
  ff.stdin.end()
  if ((await done)[0] !== 0) throw Error('Encoding failed')
}
main()
