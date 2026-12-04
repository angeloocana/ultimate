import { expect, it } from 'vitest'
import { geminiSpeech } from '../gemini-voice.ts'

it('asks Gemini TTS for raw 24 kHz PCM in the chosen voice and joins the audio it returns', async () => {
  const sent: { body: string; headers: Headers }[] = []
  const pcm = await geminiSpeech(
    'key',
    'Hello there.',
    'Charon',
    new AbortController().signal,
    async (_url, init) => {
      sent.push({
        body: init!.body as string,
        headers: new Headers(init!.headers),
      })
      return Response.json({
        steps: [
          {
            type: 'model_output',
            content: [{ type: 'audio', data: Buffer.from([1, 2]).toString('base64') }],
          },
          {
            type: 'model_output',
            content: [{ type: 'audio', data: Buffer.from([3, 4]).toString('base64') }],
          },
        ],
      })
    },
  )
  expect([...pcm]).toEqual([1, 2, 3, 4])
  const body = JSON.parse(sent[0].body)
  expect(body).toMatchObject({
    store: false,
    model: 'gemini-3.8-flash-tts',
    response_format: { mime_type: 'audio/l16', sample_rate: 24000 },
    generation_config: { speech_config: [{ voice: 'Charon' }] },
  })
  expect(body.input[0].content[0].text).toBe('Hello there.')
  expect(sent[0].headers.get('x-goog-api-key')).toBe('key')
})

it("passes Google's reason on when it refuses", async () => {
  const refused = geminiSpeech('key', 'Hi.', 'Kore', new AbortController().signal, async () =>
    Response.json({ error: { message: 'No matching speaker voice found' } }, { status: 400 }),
  )
  await expect(refused).rejects.toThrow('Gemini voice: HTTP 400: No matching speaker voice found')
})

it('keeps escaped quotes in Google error messages and falls back to raw text on non-JSON errors', async () => {
  const escaped = geminiSpeech('key', 'Hi.', 'Kore', new AbortController().signal, async () =>
    Response.json(
      { error: { message: 'Voice "Kore" is not supported in this region' } },
      { status: 400 },
    ),
  )
  await expect(escaped).rejects.toThrow(
    'Gemini voice: HTTP 400: Voice "Kore" is not supported in this region',
  )

  const body = 'a'.repeat(199)
  const plain = geminiSpeech(
    'key',
    'Hi.',
    'Kore',
    new AbortController().signal,
    async () => new Response(`${body}😀`, { status: 502 }),
  )
  await expect(plain).rejects.toHaveProperty('message', `Gemini voice: HTTP 502: ${body}`)
})
