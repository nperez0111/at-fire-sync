// Launch film. Draw all records as illustrations, without a browser session.
const apricot = '#ff985c'
exports.cuts = [0, 3.5, 8, 12, 16, 22, 27, 31]
exports.titles = [
  [
    ['Your browser,', 458, 136],
    ['unlocked.', 620, 160, apricot],
  ],
  [
    ['Your AT Protocol', 410, 112],
    ['account', 536, 121],
    ['+ recovery key', 669, 124, apricot],
  ],
  [
    ['Left a tab open', 457, 120],
    ['on your laptop?', 595, 120, apricot],
  ],
  [
    ['Jump between', 457, 121],
    ['Zen Spaces.', 603, 148, apricot],
  ],
  [
    ['Share a bookmark', 457, 112],
    ['to the Atmosphere.', 595, 109, apricot],
  ],
  [
    ['Only your browser', 450, 110],
    ['decrypts your data.', 589, 109, apricot],
  ],
  [
    ['AT Fire Sync', 407, 158],
    ['Try it on the web', 559, 109, apricot],
  ],
]

exports.draw = (i, t, u, tools) => {
  const {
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
  } = tools
  const { sin, cos, PI } = Math
  const mint = '#98efd1',
    lilac = '#c9b5ff',
    navy = '#121c3e'
  const slide = (start, duration = 0.5) => smooth((u - start) / duration)
  function panel(x, y, w, h, color = white, radius = 44) {
    box(x, y + 14, w, h, radius, '#090e29aa')
    box(x, y, w, h, radius, color, ink, 10)
  }
  function burst(start, r) {
    const p = slide(start, 0.85)
    if (!p || p === 1) return
    for (let n = 0; n < 12; n++) {
      const a = (n * PI) / 6 + p * 0.2
      spark(
        (r + p * 150) * cos(a),
        (r + p * 150) * sin(a),
        43 * sin(PI * p),
        n % 2 ? orange : white,
      )
    }
  }
  function row(label, color, y, n, active = false) {
    group(0, y, 1, 0, () => {
      panel(-352, -66, 704, 132, active ? color : white, 34)
      circle(-270, 0, 40, active ? white : color, ink, 6)
      type(['A', 'B', 'C'][n], -270, 17, 47, ink)
      type(label, 0, 19, 57, ink, 411, 735)
      path('M264 -13L277 0L264 13', null, ink, 8)
    })
  }
  function cursor(x, y, when) {
    const hit = slide(when - 0.1, 0.28)
    group(x, y, ease((u - when + 0.7) / 0.3) * (1 - 0.21 * sin(hit * PI)), -0.22, () => {
      if (hit && hit < 1) circle(0, 0, 80 * hit, null, orange, 10 * (1 - hit))
      path('M0 0L9 99L34 73L56 119L80 108L57 62L96 59Z', white, ink, 8)
    })
  }
  orbit(t, 520, -0.35 + sin(t * 1.5) * 0.12)
  if (i === 0 || i === 6) {
    sprite('pilot', -43, -30, 690, 0.15 + 0.1 * sin(2 * t))
    for (const [j, name] of ['tab', 'bookmark', 'key'].entries()) {
      const a = 0.88 + j * 0.72 + 0.24 * sin(t * 1.7)
      sprite(
        name,
        468 * cos(a),
        345 * sin(a) - 48,
        (j ? 158 : 198) * pop((u - 0.15 * j) / 0.62),
        0.2 * sin(t * 2 + j),
      )
    }
    burst(0.42, 300)
  } else if (i === 1) {
    const join = slide(2.35)
    group(0, -117 + join * 117, 1 - join, 0.05 * (1 - join), () => {
      panel(-395, -113, 790, 226)
      sprite('fox', -278, 0, 152)
      type('alice.example', 80, 24, 76, ink, 495)
    })
    group(0, 151 - join * 151, pop((u - 0.85) / 0.6) * (1 - join), -0.055, () => {
      panel(-341, -89, 682, 178, orange)
      sprite('gold', -235, 0, 128, -0.65)
      for (let n = 0; n < 8; n++)
        circle(-119 + n * 54, 0, 15 * ease((u - 1.28 - n * 0.09) / 0.23), ink)
    })
    group(0, 0, join, 0, () => {
      panel(-395, -113, 790, 226, mint)
      path('M-300 0L-268 32L-207 -36', null, ink, 21)
      type('Unlocked', 72, 33, 99, ink)
    })
    burst(2.7, 316)
  } else if (i === 2) {
    const pick = slide(1.95)
    sprite('tab', 0, -280, 186, -0.14)
    for (const [j, name] of ['Trail map', 'Train tickets', 'Weekend guide'].entries()) {
      group(
        (1 - ease((u - 0.15 * j) / 0.7)) * 840,
        0,
        j === 1 ? 1 + pick * 0.15 : 1 - pick * 0.08,
        0,
        () =>
          row(
            name,
            [mint, orange, lilac][j],
            65 + (j - 1) * (166 + 28 * pick),
            j,
            j === 1 && pick > 0.1,
          ),
      )
    }
    cursor(315 - 102 * slide(1.3), 309 - 245 * slide(1.3), 1.97)
    type('Open it here.', 0, 417, 72 * ease((u - 2) / 0.4), white)
  } else if (i === 3) {
    const swap = slide(1.75, 0.68)
    for (const [j, title] of ['Studio', 'Travel'].entries()) {
      const x = (j - swap) * 1050
      group(x, 58 + Math.abs(x) * 0.12, 1, x / 3400, () => {
        panel(-406, -269, 812, 557, j ? mint : lilac, 55)
        type(title, 0, -149, 93, ink)
        row(j ? 'Trail map' : 'Color palette', orange, -35, 0)
        row(j ? 'Train tickets' : 'Type library', ice, 126, 1)
      })
    }
    for (let j = 0; j < 2; j++)
      circle((j - 0.5) * 70, -309, 13 + 11 * (1 - Math.abs(j - swap)), j ? mint : lilac)
    cursor(170 - 135 * slide(1), -179 - 120 * slide(1), 1.73)
  } else if (i === 4) {
    const open = slide(1.5, 0.6)
    group(0, -48 - 194 * open, 1, -0.035 * (1 - open), () => {
      panel(-412, -102, 824, 204)
      sprite('bookmark', -306, 0, 146, -0.12)
      type('Trail map', -48, 25, 76, ink)
      box(146, -58, 229, 116, 58, orange)
      type('Share', 260, 20, 55, ink)
      group(0, 0, 1 - open, 0, () => cursor(355 - 88 * slide(0.85), 154 - 121 * slide(0.85), 1.44))
    })
    for (const [j, name] of ['Kipclip', 'Semble'].entries()) {
      const side = j ? 1 : -1
      group(side * 215, 66 + 8 * sin(t * 2 + j), pop((u - 1.83 - j * 0.16) / 0.62), 0, () => {
        panel(-191, -156, 382, 312)
        sprite(name, 0, -43, j ? 96 : 158)
        type(name, 0, 111, 66, ink)
      })
    }
    group(0, 382, ease((u - 2.45) / 0.5), 0, () => type('Only if you choose.', 0, 0, 77, white))
  } else {
    panel(-361, -307, 722, 508, navy)
    for (let j = 0; j < 3; j++) circle(-290 + j * 44, -246, 12, [orange, lilac, mint][j])
    path('M-350 -190H350', null, '#394d86', 7)
    const unlock = slide(1.1)
    group(0, 0, 1 - unlock, 0, () => {
      for (let j = 0; j < 3; j++)
        for (let n = 0; n < 9; n++)
          circle((n - 4) * 57, (j - 1) * 69, 13, sin(n * 8 + j + t * 7) > 0 ? ice : orange)
    })
    sprite('fox', 0, 0, 269 * unlock, 0.08 * sin(u * 3))
    sprite('gold', 0, 300 - 285 * unlock, 204 * (1 - unlock), -0.7 + unlock)
    burst(1.32, 342)
    group(0, 335, ease((u - 1.58) / 0.46), 0, () => {
      type('Your recovery key never', 0, -5, 68, white)
      type('reaches the server.', 0, 73, 71, orange)
    })
  }
}
