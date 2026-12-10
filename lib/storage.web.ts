import { errnoCode, meansNone } from './errors.shared.ts'

type Store = 'localStorage' | 'sessionStorage'

export function readStored(store: Store, key: string, ifMissing?: string): string | undefined {
  try {
    return globalThis[store].getItem(key) ?? ifMissing
  } catch (error) {
    return meansNone(error)
  }
}

export function writeStored(store: Store, key: string, value: string): boolean {
  try {
    globalThis[store].setItem(key, value)
    return true
  } catch (error) {
    const code = errnoCode(error)
    if (code !== 'SecurityError' && code !== 'QuotaExceededError') throw error
    return false
  }
}

export function dropStored(store: Store, key: string): boolean {
  try {
    globalThis[store].removeItem(key)
    return true
  } catch (error) {
    const code = errnoCode(error)
    if (code !== 'SecurityError' && code !== 'QuotaExceededError') throw error
    return false
  }
}
