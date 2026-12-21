// Allow room for indentation beyond the 256 KiB Sync payload limit.
const maxLength = 1024 * 1024
const maxDepth = 64

// Compare decimal values, allowing equivalent spellings such as 0.10 and 1e-1.
function decimal(token: string) {
  const [mantissa, exponent = '0'] = token.split(/[eE]/)
  const point = mantissa.indexOf('.')
  const fraction = point < 0 ? 0 : mantissa.length - point - 1
  const digits = mantissa.replace('.', '').replace(/^-?0*/, '')
  if (!digits) return '0'
  let end = digits.length
  while (digits[end - 1] === '0') end--
  return digits.slice(0, end) + 'e' + (Number(exponent) - fraction + digits.length - end)
}

function numberLength(token: string) {
  const value = Number(token)
  const printed = String(value)
  if (
    !Number.isFinite(value) ||
    Object.is(value, -0) ||
    (Number.isInteger(value) && !Number.isSafeInteger(value)) ||
    (token !== printed && decimal(token) !== decimal(printed))
  )
    throw new Error('Number cannot be represented safely.')
  return printed.length
}

/** Reject records that would lose data or expand excessively in the two-space editor. */
export function parseInspectorJson(text: string): unknown {
  if (text.length > maxLength) throw new Error('JSON is too large.')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('Invalid JSON.')
  }

  // Native parsing validates syntax. Scan the source for keys and numbers it may
  // have collapsed, counting output characters without formatting the tree.
  const stack: (Set<string> | undefined)[] = []
  const tokens = /"|[-\d][\d.eE+-]*|true|false|null|[{}[\],:]/g
  let size = 0
  let previous = ''
  for (let match; (match = tokens.exec(text));) {
    const token = match[0]
    const depth = stack.length
    if (token === '}' || token === ']') {
      stack.pop()
      if (previous !== '{' && previous !== '[') size += 1 + 2 * (depth - 1)
    } else if (previous === '[' || previous === '{' || previous === ',') {
      size += 1 + 2 * depth
    }

    if (token === '"') {
      let end = tokens.lastIndex
      while (text[end] !== '"') end += text[end] === '\\' ? 2 : 1
      tokens.lastIndex = end + 1
      const string: string = JSON.parse(text.slice(match.index, end + 1))
      const keys = stack.at(-1)
      if (keys && previous !== ':') {
        if (keys.has(string)) throw new Error('Duplicate JSON key.')
        keys.add(string)
      }
      size += JSON.stringify(string).length
    } else if (/^[-\d]/.test(token)) {
      size += numberLength(token)
    } else {
      if (token === '{' || token === '[') {
        if (depth >= maxDepth) throw new Error('JSON is nested too deeply.')
        stack.push(token === '{' ? new Set() : undefined)
      }
      size += token === ':' ? 2 : token.length
    }
    if (size > maxLength) throw new Error('Formatted JSON is too large.')
    previous = token
  }
  return value
}
