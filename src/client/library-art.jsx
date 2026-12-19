/** @jsxImportSource hono/jsx/dom */
import { useId } from 'hono/jsx/dom'
export function BookmarkOrbit({ mark }) {
  return (
    <svg class="bookmark-orbit" viewBox="0 0 300 208" aria-hidden="true">
      <g fill="#a0b6ff">
        <path d="M37 67q1 10 9 11-8 1-9 11-1-10-9-11 8-1 9-11M201 13q1 8 7 9-6 1-7 9-1-8-7-9 6-1 7-9" />
        <circle cx="92" cy="33" r="2" />
        <circle cx="220" cy="125" r="2" />
        <circle cx="14" cy="124" r="1.5" />
        <circle cx="266" cy="87" r="1.5" />
        <circle cx="164" cy="48" r="1.5" />
        <circle cx="182" cy="128" r="1" />
      </g>
      <path fill="#ff985c" d="M244 98q1 8 7 9-6 1-7 9-1-8-7-9 6-1 7-9" />
      <path fill="#354dac" d="M0 164Q138 103 300 176V208H0Z" />
      <path
        fill="#5273d4"
        d="M0 164Q49 142 122 138l-34 15 42-1-34 19-44 1-19 36H0ZM190 142q58 9 110 34v32h-41l-16-18 25-2-75-22 28-3Z"
      />
      <path
        stroke="#b8cdff"
        stroke-width="4"
        d="M0 164Q138 103 300 176M36 181l31-5m89-23 27 3m-5 25 42 9"
      />
      <path
        stroke="#a0b6ff"
        stroke-width="1.5"
        stroke-dasharray="3 6"
        d="M108 76C-92 173 64 211 228 80S146 60 136 64"
      />
      <g transform="translate(117 90) rotate(-21)" stroke="#302e4d" stroke-width="2.5">
        <path fill="#ff872e" d="M-5 14Q-39 53-61 8Q-40 24-19 7" />
        <path fill="#fff3d8" d="M-61 8q9 20 24 22l-5-7 7-1-3-5Z" />
        <path
          fill="white"
          d="M-17 9q-8 4-12 21l8 3 7-10-3 23h12l6-11 3 11h12l-3-23q19 9 23-10l-7-3-12 5Z"
        />
        <image href={mark} x="-31" y="-37" width="62" height="62" />
      </g>
      <g fill="#ff7940" stroke="#fff3d8" stroke-width="2">
        <path transform="translate(170 77) rotate(23)" d="M-8-12H8v24L0 6l-8 6Z" />
        <path transform="translate(245 52) rotate(34) scale(.8)" d="M-8-12H8v24L0 6l-8 6Z" />
        <path transform="translate(59 145) rotate(-25) scale(.68)" d="M-8-12H8v24L0 6l-8 6Z" />
      </g>
    </svg>
  )
}

export function LibraryTitle() {
  return (
    <h1>
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <path fill="#ff985c" d="M17 3h16a3 3 0 0 1 3 3v26l-11-7-11 7V6a3 3 0 0 1 3-3Z" />
        <path fill="currentColor" d="M7 8h16a3 3 0 0 1 3 3v26l-11-7-11 7V11a3 3 0 0 1 3-3Z" />
        <path d="M11 16h8" />
      </svg>
      Bookmarks
    </h1>
  )
}

function path(d, fill, attributes) {
  return <path d={d} fill={fill} {...attributes} />
}

function line(d, stroke, width) {
  return path(d, 'none', { stroke, 'stroke-width': width })
}

function glint(x, y, size, fill) {
  return path('M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z', fill, {
    transform: `translate(${x} ${y}) scale(${size})`,
  })
}

export function EmptyArt({ glyph }) {
  const id = useId()
  const gradients = {
    amber: ['#ffda79', '#ff873b'],
    iris: ['#b0baff', '#6966dc'],
    paper: ['#fffef9', '#eeeaff'],
    inside: ['#ffa03c', '#ba451f'],
  }
  const amber = `url(#${id}-amber)`,
    iris = `url(#${id}-iris)`,
    paper = `url(#${id}-paper)`
  const folder = glyph === 'folder'
  return (
    <svg
      class="empty-art"
      viewBox="0 0 160 124"
      aria-hidden="true"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <defs>
        {Object.entries(gradients).map(([name, [light, shade]]) => (
          <linearGradient key={name} id={`${id}-${name}`} x2="25%" y2="100%">
            <stop offset="0" stop-color={light} />
            <stop offset="1" stop-color={shade} />
          </linearGradient>
        ))}
      </defs>
      <ellipse cx="80" cy="110" rx="51" ry="5" fill="#62517b" opacity="0.13" />
      {folder && (
        <path
          d="M29 99 20 41Q19 33 27 33H49C57 33 56 41 65 41H119Q126 41 126 49L120 101Z"
          fill={`url(#${id}-inside)`}
          stroke="#ec792e"
        />
      )}
      <g transform={folder ? 'translate(6 6) scale(.93)' : 'translate(0 0)'}>
        <rect
          x="49"
          y="25"
          width="61"
          height="77"
          rx="8"
          fill={iris}
          transform="rotate(15 80 75)"
        />
        <rect
          x="47"
          y="22"
          width="61"
          height="78"
          rx="8"
          fill={folder ? '#d9dcff' : amber}
          transform="rotate(-18 80 75)"
        />
        <g transform="rotate(-6 80 62)">
          <rect x="49" y="19" width="63" height="83" rx="8" fill="#39306e" opacity="0.18" />
          <rect x="49" y="16" width="63" height="83" rx="8" fill={paper} stroke="#d1cfea" />
          {path('M61 16H79V47L70 40 61 47Z', '#453575', { opacity: 0.12 })}
          {path('M60 16H78V44L69 37 60 44Z', folder ? iris : amber)}
          {line('M63 16H76', folder ? '#c7ceff' : '#ffe5a0', 1.5)}
          {line('M87 30H101M87 37H96', '#c4c6e4', 3)}
          {line('M61 59H99M61 68H88M61 77H79', '#cccce6', 4)}
        </g>
      </g>
      {folder && (
        <>
          <path
            d="M29 99 37 64Q38 58 45 58L131 52Q139 52 137 60L127 99Q125 106 118 106H37Q30 106 29 99Z"
            fill={amber}
            stroke="#f58934"
          />
          {line('M38 65Q39 60 45 60L130 54Q135 54 135 58', '#ffe8ad', 2)}
          {path(
            'M68 76Q69 73 72 73L96 72Q99 72 98 75L97 81Q96 84 93 84L69 85Q66 85 67 82Z',
            '#fff2ca',
          )}
          {line('M74 79 91 78', '#e89746', 2)}
        </>
      )}
      {glyph === 'search' && (
        <>
          {line('M111 83 133 105', '#514cb4', 10)}
          {line('M117 88 133 104', iris, 11)}
          {line('M119 87 133 101', '#c3caff', 2)}
          <circle
            cx="96"
            cy="67"
            r="24"
            fill="#e3edff"
            fill-opacity="0.88"
            stroke="#5753bb"
            stroke-width="7"
          />
          <circle cx="96" cy="66" r="24" fill="none" stroke={iris} stroke-width="5" />
          {line('M81 63Q83 54 92 52', '#fff', 3)}
          {glint(103, 72, 0.72, '#fff')}
        </>
      )}
      {['recent', 'refresh'].includes(glyph) && (
        <>
          <circle cx="108" cy="84" r="23" fill="#544db3" />
          <circle cx="108" cy="82" r="23" fill={iris} stroke="#d5d9ff" />
          {line(
            glyph === 'recent'
              ? 'M108 68V82L117 87'
              : 'M97 79A11 11 0 0 1 117 76L119 79M119 72V79H112M119 85A11 11 0 0 1 99 88L97 85M97 92V85H104',
            '#fff',
            3,
          )}
        </>
      )}
      {glint(128, 22, 1, '#ffb344')}
      {glint(139, 34, 0.48, '#9c9bff')}
      {glint(24, folder ? 20 : 37, 0.7, '#9494f5')}
      <circle cx="17" cy="82" r="2" fill="#ffac50" />
    </svg>
  )
}
