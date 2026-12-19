/** @jsxImportSource hono/jsx/dom */
const paths = {
  live: 'M8 7V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2M4 7h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM2 12h15',
  toolbar:
    'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM2 9h20M6 6.5h.2M9 6.5h.2',
  menu: 'M4 6h.2M8 6h12M4 12h.2M8 12h12M4 18h.2M8 18h12',
  mobile: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM11 18.5h2',
  unfiled: 'M3 13l3-9h12l3 9v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM3 13h5a4 4 0 0 0 8 0h5',
  all: 'M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4.5L5 21Z',
  recent: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3.5 2',
  folder:
    'M2.5 6a2 2 0 0 1 2-2h5L12 7h7.5a2 2 0 0 1 2 2v8.5a2.5 2.5 0 0 1-2.5 2.5H5a2.5 2.5 0 0 1-2.5-2.5ZM3 10.5h18',
  move: 'M10 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v2M12 17h10m-4-4 4 4-4 4',
  next: 'm9 6 6 6-6 6',
  back: 'm10 5-7 7 7 7M3 12h18',
  up: 'M12 20V4m-7 7 7-7 7 7',
  down: 'M12 4v16m-7-7 7 7 7-7',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',
  add: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  more: 'M5 11.5a.5.5 0 1 0 0 1 .5.5 0 1 0 0-1M12 11.5a.5.5 0 1 0 0 1 .5.5 0 1 0 0-1M19 11.5a.5.5 0 1 0 0 1 .5.5 0 1 0 0-1',
  code: 'm6 7-5 5 5 5M18 7l5 5-5 5M14 4l-4 16',
  link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  separator: 'M4 12h16',
  copy: 'M9 10a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10a1 1 0 0 1-1-1ZM15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1',
  share: 'M12 15V2m-5 5 5-5 5 5M6 10H4v11h16V10h-2',
  edit: 'M4 16 17 3l4 4L8 20l-5 1ZM14 6l4 4',
  delete: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  lock: 'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14v3',
  refresh: 'M3 10a9 9 0 0 1 15-4l3 3m0-6v6h-6m6 5a9 9 0 0 1-15 4l-3-3m0 6v-6h6',
}

export function Icon({ name }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}
export function Command({ glyph, children, ...props }) {
  return (
    <button type="button" {...props}>
      <Icon name={glyph} />
      <span>{children}</span>
    </button>
  )
}
export function IconButton({ glyph, label, class: className = '', ...props }) {
  return (
    <button type="button" class={`icon-button ${className}`.trim()} aria-label={label} {...props}>
      <Icon name={glyph} />
    </button>
  )
}
