import { isObject, parseJson } from '../../../lib/object.shared.ts'
import { dropStored, readStored, writeStored } from '../../../lib/storage.web.ts'
import { attached } from './attachments.ts'
import type { DraftFile, PastedImage } from './attachments.ts'

const maxStoredImageChars = 2_000_000

function storedAttachments<T>(name: string, valid: (value: unknown) => value is T): T[] {
  const stored = readStored('localStorage', name)
  if (stored === undefined) return []
  const value = parseJson(stored)
  if (Array.isArray(value) && value.every(valid)) return value
  dropStored('localStorage', name)
  return []
}

export function storedImages(key: string): PastedImage[] {
  return storedAttachments(
    `${key}.images`,
    (value): value is PastedImage =>
      isObject(value) && typeof value.data === 'string' && typeof value.mimeType === 'string',
  )
}

export function storedFiles(key: string): DraftFile[] {
  return storedAttachments(
    `${key}.files`,
    (value): value is DraftFile =>
      isObject(value) &&
      ['id', 'name', 'size', 'mimeType', 'path'].every((field) => typeof value[field] === 'string'),
  )
}

function storeAttachments(name: string, value: unknown[]) {
  if (!value.length || !writeStored('localStorage', name, JSON.stringify(value)))
    dropStored('localStorage', name)
}

export function storeFiles(key: string, files: DraftFile[]) {
  storeAttachments(`${key}.files`, files.filter(attached))
}

export function storeImages(key: string, images: PastedImage[]) {
  const base64Chars = images.reduce((total, image) => total + image.data.length, 0)
  storeAttachments(`${key}.images`, base64Chars > maxStoredImageChars ? [] : images)
}
