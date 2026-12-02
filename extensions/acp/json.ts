import { isObject } from '../../lib/object.shared.ts'

export const record = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {})
