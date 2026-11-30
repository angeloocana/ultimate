import { api, defineWebExtension, FileUpload, provide } from '@/sdk/solid'
import { base64 } from '../../lib/base64.web.ts'
import { KEPT_MS, MAX_FILE_BYTES_FOR_12_MB_ACTION } from './limits.shared.ts'
import { UploadAction } from './refs.ts'

async function upload(file: File) {
  return api.action(UploadAction, { name: file.name, data: await base64(file) })
}

const uploads = { upload, maxBytes: MAX_FILE_BYTES_FOR_12_MB_ACTION, keptMs: KEPT_MS }

export default defineWebExtension({ provides: [provide(FileUpload, () => () => uploads)] })
