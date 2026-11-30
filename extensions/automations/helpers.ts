export const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export function required(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required`)
  return value.trim()
}
