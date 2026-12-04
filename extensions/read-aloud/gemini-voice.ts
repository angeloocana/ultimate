import { sliceWhole } from '../../lib/format.shared.ts'
import { isObject, parseJson } from '../../lib/object.shared.ts'
import type { GeminiVoice } from './refs.ts'

const MODEL = 'gemini-3.8-flash-tts'
const URL = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const STYLE = 'natural, calm and conversational, like reading a message to a colleague'

type Interaction = { steps?: { content?: { type?: string; data?: string }[] }[] }

function errorReason(body: string) {
  const parsed = parseJson(body)
  if (isObject(parsed)) {
    const error = parsed.error
    if (isObject(error) && typeof error.message === 'string' && error.message.trim())
      return error.message.trim()
    if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message.trim()
  }
  return sliceWhole(body, 200)
}

export async function geminiSpeech(
  key: string,
  text: string,
  voice: GeminiVoice,
  signal: AbortSignal,
  request: typeof fetch = fetch,
) {
  const response = await request(URL, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      store: false,
      model: MODEL,
      input: [
        {
          type: 'user_input',
          content: [
            { type: 'text', text, annotations: [{ type: 'speech_metadata', style: STYLE }] },
          ],
        },
      ],
      response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: 24000 },
      generation_config: { speech_config: [{ voice }] },
    }),
  })
  const body = await response.text()
  if (!response.ok) {
    const message = errorReason(body)
    throw new Error(`Gemini voice: HTTP ${response.status}${message ? `: ${message}` : ''}`)
  }
  const parsed = parseJson(body)
  const audio = (isObject(parsed) ? (parsed as Interaction).steps : undefined)
    ?.flatMap((step) => step.content ?? [])
    .filter((part) => part.type === 'audio' && part.data)
    .map((part) => Buffer.from(part.data!, 'base64'))
  if (!audio?.length) throw new Error('Gemini voice: the answer held no audio')
  return Buffer.concat(audio)
}
