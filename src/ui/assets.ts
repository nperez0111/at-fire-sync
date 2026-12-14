declare const __STATIC_BASE__: string

// The unbundled Firefox test harness serves the same files at the root.
export const asset = (file: string) =>
  `${typeof __STATIC_BASE__ === 'string' ? __STATIC_BASE__ : ''}/${file}`
