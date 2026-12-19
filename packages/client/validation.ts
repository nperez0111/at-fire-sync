import * as v from 'valibot'

// Valibot issues can contain plaintext passwords or other sensitive inputs.
export function parse<T extends v.GenericSchema>(schema: T, value: unknown): v.InferOutput<T> {
  const result = v.safeParse(schema, value, { abortEarly: true })
  if (!result.success) throw new Error('Invalid Sync record fields')
  return result.output
}

// Keep the full object on the write path, including unknown Firefox fields.
const jsonObject = v.custom<Record<string, unknown>>(
  (value) => value !== null && typeof value === 'object' && !Array.isArray(value),
)
const string = v.string()
export const nonempty = v.pipe(string, v.nonEmpty())
export const integer = v.pipe(v.number(), v.safeInteger())
export const object = (value: unknown) => parse(jsonObject, value)
export const text = (value: unknown) => parse(string, value)
export const required = (value: unknown) => parse(nonempty, value)
