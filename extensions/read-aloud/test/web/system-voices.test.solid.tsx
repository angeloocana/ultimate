import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'

const harness = vi.hoisted(() => ({
  spoken: [] as { text: string; voice: unknown }[],
  said: [] as string[],
  clips: [] as string[],
  gesture: false,
  audio: undefined as string | undefined,
  loadVoices: (_slots?: number) => {},
  chosen: null as unknown,
  system: undefined as unknown,
  notices: [] as unknown[],
}))
vi.mock('@/sdk/solid', async () => {
  const { createSignal } = await import('solid-js')
  return {
    api: {
      action: (ref: { name: string }, args: { text?: string; voice?: unknown }) => {
        if (ref.name === 'voices')
          return Promise.resolve([
            {
              id: 'openai',
              label: 'OpenAI',
              voices: [{ id: 'cedar', label: 'cedar' }],
              ready: true,
            },
          ])
        if (ref.name === 'speak' && args.text)
          harness.spoken.push({ text: args.text, voice: args.voice })
        if (ref.name === 'speak' && harness.audio)
          return Promise.resolve({ mime: 'audio/wav', audio: harness.audio })
        return new Promise(() => undefined)
      },
    },
    errorMessage: String,
    ROOT: 1,
    useAction: () => {
      const openai = {
        id: 'openai',
        label: 'OpenAI',
        voices: [{ id: 'cedar', label: 'cedar' }],
        ready: true,
      }
      const [data, setData] = createSignal<unknown[] | undefined>([openai])
      harness.loadVoices = (slots) => setData(slots ? [{ ...openai, slots }] : undefined)
      return { data, refetch: async () => undefined }
    },
    useEvent: () => undefined,
    useSystem: () => () => harness.system,
    notify: (notice: unknown) => harness.notices.push(notice),
    useUiState: (key: string, initial: unknown) =>
      createSignal<unknown>(key === 'ext.speech.voice' ? harness.chosen : initial),
  }
})

class FakeSynth extends EventTarget {
  voices: unknown[] = []
  getVoices = () => this.voices
  cancel() {}
  speak(utterance: { text: string }) {
    harness.said.push(utterance.text)
  }
}

beforeEach(() => {
  vi.resetModules()
  harness.spoken.length = 0
  harness.said.length = 0
  harness.clips.length = 0
  harness.audio = undefined
  harness.notices.length = 0
  harness.system = undefined
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      text: string
      constructor(text: string) {
        this.text = text
      }
      addEventListener() {}
    },
  )
})

const speakWith = async (synth: FakeSynth, chosen: unknown) => {
  harness.chosen = chosen
  vi.stubGlobal('speechSynthesis', synth)
  vi.stubGlobal(
    'Audio',
    class {
      src = ''
      unlocked = false
      addEventListener() {}
      async play() {
        this.unlocked ||= harness.gesture
        if (!this.unlocked) throw new Error('Needs a gesture')
        harness.clips.push(this.src)
      }
    },
  )
  const { speech } = await import('../../voice.solid.tsx')
  const { splitSentences } = await import('../../speech.web.ts')
  flush()
  const say = () => {
    speech.load('reply', [], true)
    speech.push('reply', splitSentences('Hello there.', true).sentences[0])
  }
  return { speech, say }
}

it('speaks with the first ready provider when nothing is chosen and the browser has no system voices', async () => {
  const { say } = await speakWith(new FakeSynth(), null)
  say()
  await vi.waitFor(() =>
    expect(harness.spoken).toEqual([
      { text: 'Hello there.', voice: { provider: 'openai', id: 'cedar' } },
    ]),
  )
  expect(harness.said).toEqual([])
})

it('keeps the chosen system voice, including voices that load late, and never asks a provider', async () => {
  const synth = new FakeSynth()
  const { speech, say } = await speakWith(synth, { provider: 'system', id: 'default' })
  synth.voices = [{ name: 'Late voice' }]
  synth.dispatchEvent(new Event('voiceschanged'))
  flush()
  expect(speech.serverVoice()).toBeUndefined()
  say()
  expect(harness.said).toEqual(['Hello there.'])
  expect(harness.spoken).toEqual([])
})

it('a chosen provider that is gone falls back to the system voice in the browser, never another provider', async () => {
  const synth = new FakeSynth()
  synth.voices = [{ name: 'Voice' }]
  const { speech, say } = await speakWith(synth, { provider: 'caramel', id: 'female' })
  expect(speech.serverVoice()).toBeUndefined()
  say()
  expect(harness.said).toEqual(['Hello there.'])
  expect(harness.spoken).toEqual([])
})

it('keeps the rewrite local when the chosen provider is gone, never sending text to the summary model', async () => {
  const synth = new FakeSynth()
  synth.voices = [{ name: 'Voice' }]
  const { speech } = await speakWith(synth, { provider: 'demo', id: 'low' })
  expect(speech.local()).toBe(true)
})

it('rewrites with the summary model for the system voice, as before speech providers', async () => {
  const synth = new FakeSynth()
  synth.voices = [{ name: 'Voice' }]
  const { speech } = await speakWith(synth, { provider: 'system', id: 'default' })
  expect(speech.local()).toBe(false)
})

it('rewrites remotely for a known remote provider', async () => {
  const { speech } = await speakWith(new FakeSynth(), { provider: 'openai', id: 'cedar' })
  expect(speech.local()).toBe(false)
})

it('lists no providers and raises no error while speech is off', async () => {
  harness.system = { extensions: [{ name: 'speech', enabled: false }] }
  const synth = new FakeSynth()
  synth.voices = [{ name: 'Voice' }]
  const { speech, say } = await speakWith(synth, { provider: 'openai', id: 'cedar' })
  expect(speech.serverVoice()).toBeUndefined()
  say()
  expect(harness.said).toEqual(['Hello there.'])
  expect(harness.spoken).toEqual([])
  expect(harness.notices).toEqual([])
})

it('Read aloud unlocks a provider voice that has not played yet, and the taps before it play nothing', async () => {
  const synth = new FakeSynth()
  synth.voices = [{ name: 'Voice' }]
  await speakWith(synth, { provider: 'openai', id: 'cedar' })
  const { read } = await import('../../player.solid.tsx')
  for (const type of ['pointerdown', 'pointerup', 'keydown']) dispatchEvent(new Event(type))
  expect(harness.clips).toEqual([])
  harness.gesture = true
  read(parseConversationId(5), 1, 'Hello.')
  harness.gesture = false
  expect(harness.clips).toEqual([expect.stringMatching(/^data:audio\/wav;base64,/)])
})

it('a voice list that loads after the tap still plays through the audio element that tap unlocked', async () => {
  const { speech, say } = await speakWith(new FakeSynth(), { provider: 'openai', id: 'cedar' })
  harness.loadVoices()
  flush()
  harness.audio = 'c3Bva2Vu'
  harness.gesture = true
  speech.unlock()
  harness.gesture = false
  harness.loadVoices(3)
  flush()
  say()
  await vi.waitFor(() => expect(harness.clips.at(-1)).toBe('data:audio/wav;base64,c3Bva2Vu'))
})
