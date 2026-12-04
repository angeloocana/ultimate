import { randomUUID } from 'node:crypto'
import { closeSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, open, readFile, readlink, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { errnoCode, isMissing, settled } from './errors.shared.ts'

export async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch (error) {
    if (!isMissing(error)) throw error
    return fallback
  }
}

export async function writeTarget(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if (!isMissing(error)) throw error
  }
  const parent = await writeTarget(dirname(path))
  const target = join(parent, basename(path))
  try {
    return await writeTarget(resolve(parent, await readlink(target)))
  } catch (error) {
    const code = errnoCode(error)
    const missingOrNotSymlink = code === 'ENOENT' || code === 'EINVAL'
    if (missingOrNotSymlink) return target
    throw error
  }
}

const temporarySibling = (path: string) => join(dirname(path), `.${randomUUID()}.tmp`)

export function writeTextAtomicallySync(path: string, text: string) {
  const temporary = temporarySibling(path)
  const file = openSync(temporary, 'wx')
  try {
    try {
      writeFileSync(file, text, { flush: true })
    } finally {
      closeSync(file)
    }
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}

export async function writeAtomically(
  path: string,
  content: string | Uint8Array,
  { mode, followSymlinks = true }: { mode?: number; followSymlinks?: boolean } = {},
) {
  const target = followSymlinks ? await writeTarget(path) : path
  await mkdir(dirname(target), { recursive: true })
  const temporary = temporarySibling(target)
  try {
    const file = await open(temporary, 'wx', mode)
    try {
      await file.writeFile(content)
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(temporary, target)
  } finally {
    await rm(temporary, { force: true })
  }
}

export const writeTextAtomically = (
  path: string,
  text: string,
  options?: { mode?: number; followSymlinks?: boolean },
) => writeAtomically(path, text, options)

export const writeJson = (path: string, value: unknown, options: { mode?: number } = {}) =>
  writeTextAtomically(path, JSON.stringify(value, null, 2) + '\n', options)

const writesSerializedByPath = new Map<string, Promise<void>>()
export async function updateJson<T>(
  path: string,
  readAndValidate: (path: string) => Promise<T>,
  modify: (value: T) => void,
) {
  const target = await writeTarget(path)
  const readModifyWrite = settled(writesSerializedByPath.get(target) ?? Promise.resolve()).then(
    async () => {
      const value = await readAndValidate(target)
      modify(value)
      await writeJson(target, value)
    },
  )
  writesSerializedByPath.set(target, readModifyWrite)
  try {
    await readModifyWrite
  } finally {
    if (writesSerializedByPath.get(target) === readModifyWrite)
      writesSerializedByPath.delete(target)
  }
}
