import type { AttachedFile } from '../../../lib/attachments.shared.ts'

export type DraftFile = AttachedFile & {
  id: string
  note?: string
  progress?: number
  image?: string
}
export type PastedImage = { data: string; mimeType: string; note?: string }

export const attached = (file: AttachedFile) => !!(file.path || file.line)

export const uploadFor = <Upload extends { accepts?: string }>(
  uploads: readonly Upload[],
  mimeType: string,
) =>
  uploads.findLast((upload) => upload.accepts && mimeType.startsWith(upload.accepts)) ??
  uploads.findLast((upload) => !upload.accepts)

export function uploadedAt(path: string): number | undefined {
  const uploadTimestampMsMatch = /\/attachments\/(\d{13})-[^/]+\/[^/]+$/.exec(path)
  return uploadTimestampMsMatch ? Number(uploadTimestampMsMatch[1]) : undefined
}
