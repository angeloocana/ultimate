export const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

export const detachJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export const stringOrEmpty = (value: unknown) => (typeof value === 'string' ? value : '')

export const trimmedString = (value: unknown) => stringOrEmpty(value).trim()
