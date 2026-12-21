import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  draftStreamFrameSchema,
  type DraftCommand,
  type DraftProgress,
  type DraftTerminal,
} from '#/shared/reply/draft-session'
import { createDraftStageOwners } from '../reply/draft-stage-owner.server'
import type { DraftStageAck, DraftStageSink } from '../reply/draft-stage-contract.server'
import { deferred, fakeClock, flush, T0 } from '../reply/draft-stage-owner.test-fixtures'
import { DRAFT_CHANNEL_MAX_FRAMES, draftChannelResponse } from './draft-channel.server'

const logs = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }))
vi.mock('#/shared/observability/logger', () => ({ getLogger: () => logs }))
beforeEach(() => vi.clearAllMocks())

const uuid = '63c14fbc-9c55-47d8-a906-72a85754cc51'
const NONCE = 'subscriber-aaaaaaaa'
const OTHER = 'subscriber-bbbbbbbb'
const identity = {
  v: 3 as const,
  propertyId: uuid,
  reviewId: uuid,
  expectedReply: null,
  observedCycle: null,
  requestKey: uuid,
  replyInputVersion: uuid,
  voiceVersion: '1'.repeat(64),
  profileVersion: '2'.repeat(64),
  catalogueVersion: '3'.repeat(64),
  target: { kind: 'review_language' as const },
  targetTag: null,
  nonce: NONCE,
  generation: 1,
  preparation: 'explicit' as const,
  trigger: 'draft' as const,
}
const command = (kind: DraftCommand['kind'], extra: object = {}): DraftCommand =>
  ({
    ...identity,
    kind,
    ...(kind === 'reattach' ? { generation: 2 } : {}),
    ...(kind === 'choose_template' ? { position: 0 } : {}),
    ...extra,
  }) as DraftCommand
const start = command('start')
const preview: DraftTerminal = {
  status: 'writer_preview',
  scenario: 'money',
  text: 'Let us check this charge with you directly.',
  target: { kind: 'review_language' },
  languageTag: 'en-Latn',
  guestLanguage: 'en-Latn',
  overrides: [],
  credential: 'rv1.writer-preview-v1.opaque',
  expiresAt: 1_700_000_000_000,
  voiceVersion: identity.voiceVersion,
  profileVersion: identity.profileVersion,
  catalogueVersion: identity.catalogueVersion,
  replyInputVersion: uuid,
}
const NEUTRAL = { status: 'unavailable', reason: 'unavailable' }
const ack = (
  state: DraftStageAck['state'],
  nonce = NONCE,
  generation = 1,
): DraftStageAck => ({ nonce, generation, state })
const control = (state: string, generation = 1) => ({
  status: 'control',
  nonce: NONCE,
  generation,
  state,
})
type Sink = DraftStageSink<DraftTerminal, DraftProgress>
type Terminal = (result: DraftTerminal) => false | undefined

/** A scripted run: captures the sink and resolves its acknowledgement on demand. */
function scripted(early?: (sink: Sink) => void) {
  const gate = deferred<DraftStageAck>()
  let captured: Sink | null = null
  const run = vi.fn(async (sink: Sink) => {
    captured = sink
    early?.(sink)
    return gate.promise
  })
  const disconnect = vi.fn(async () => undefined)
  const sink = () => {
    if (!captured) throw new Error('run was not called')
    return captured
  }
  const terminal = (result: unknown) =>
    (sink().terminal as Terminal)(result as DraftTerminal)
  return { run, disconnect, gate, sink, terminal }
}

async function lines(response: Response) {
  const raw = await response.text()
  return {
    raw,
    frames: raw
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line)),
  }
}

function reader(response: Response) {
  const body = response.body
  if (!body) throw new Error('no body')
  const stream = body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  return {
    stream,
    async next(): Promise<unknown | 'eof'> {
      for (;;) {
        const index = pending.indexOf('\n')
        if (index >= 0) {
          const line = pending.slice(0, index)
          pending = pending.slice(index + 1)
          return JSON.parse(line)
        }
        const chunk = await stream.read()
        if (chunk.done) return 'eof'
        pending += decoder.decode(chunk.value)
      }
    },
  }
}

function expectStrictFrames(raw: string) {
  expect(raw.endsWith('\n')).toBe(true)
  const parts = raw.split('\n')
  expect(parts.at(-1)).toBe('')
  parts.slice(0, -1).forEach((line, index) => {
    const frame = JSON.parse(line)
    expect(draftStreamFrameSchema.parse(frame)).toEqual(frame)
    expect(Object.keys(frame).sort()).toEqual(['event', 'sequence', 'v'])
    expect(frame.sequence).toBe(index + 1)
  })
}

describe('v3 draft channel response', () => {
  it('sends early sink events only after the attached acknowledgement, then one terminal', async () => {
    const script = scripted((sink) => {
      sink.progress({ status: 'progress', step: 'reading' })
      sink.control(ack('template_available'))
    })
    const response = draftChannelResponse(start, script.run, script.disconnect)
    expect(response.headers.get('content-type')).toBe(
      'application/x-ndjson; charset=utf-8',
    )
    expect(response.headers.get('cache-control')).toContain('no-store')
    await flush()
    expect(script.run).toHaveBeenCalledOnce()
    script.gate.resolve(ack('attached'))
    await flush()
    script.sink().progress({ status: 'progress', step: 'writing' })
    script.sink().control(ack('in_progress'))
    expect(script.terminal(preview)).toBeUndefined()
    expect(script.terminal(preview)).toBe(false)
    script.sink().progress({ status: 'progress', step: 'checking' })
    script.sink().close()
    const { raw, frames } = await lines(response)
    expectStrictFrames(raw)
    expect(frames.map((frame) => frame.event)).toEqual([
      control('attached'),
      { status: 'progress', step: 'reading' },
      control('template_available'),
      { status: 'progress', step: 'writing' },
      control('in_progress'),
      preview,
    ])
    expect(frames.every((frame) => frame.v === 3)).toBe(true)
    expect(script.disconnect).not.toHaveBeenCalled()
  })

  it.each([
    ['promote', 'promoted'],
    ['choose_template', 'in_progress'],
    ['detach', 'detached'],
    ['promote', 'unavailable'],
    ['detach', 'unavailable'],
  ] as const)('answers %s with the single control frame %s', async (kind, state) => {
    const generation = 1
    const script = scripted((sink) => {
      sink.progress({ status: 'progress', step: 'writing' })
      sink.control(ack('template_available'))
    })
    const response = draftChannelResponse(command(kind), script.run, script.disconnect)
    await flush()
    expect(script.terminal(preview)).toBe(false)
    script.gate.resolve(ack(state, NONCE, generation))
    const { raw, frames } = await lines(response)
    expectStrictFrames(raw)
    expect(frames.map((frame) => frame.event)).toEqual([control(state, generation)])
    expect(script.terminal(preview)).toBe(false)
    expect(script.disconnect).not.toHaveBeenCalled()
  })

  it.each([
    ['promote', 'attached'],
    ['promote', 'detached'],
    ['choose_template', 'promoted'],
    ['detach', 'in_progress'],
    ['start', 'promoted'],
    ['join', 'detached'],
    ['reattach', 'template_available'],
  ] as const)('turns a %s acknowledged as %s into unavailable', async (kind, state) => {
    const generation = kind === 'reattach' ? 2 : 1
    const script = scripted()
    const response = draftChannelResponse(command(kind), script.run, script.disconnect)
    await flush()
    script.gate.resolve(ack(state, NONCE, generation))
    const { frames } = await lines(response)
    expect(frames.map((frame) => frame.event)).toEqual([
      control('unavailable', generation),
    ])
    expect(script.disconnect).not.toHaveBeenCalled()
  })

  it.each(['in_progress', 'unavailable'] as const)(
    'closes an attachment answered %s after its one control frame',
    async (state) => {
      const script = scripted()
      const response = draftChannelResponse(
        command('join'),
        script.run,
        script.disconnect,
      )
      await flush()
      script.gate.resolve(ack(state))
      const { frames } = await lines(response)
      expect(frames.map((frame) => frame.event)).toEqual([control(state)])
      expect(script.terminal(preview)).toBe(false)
      expect(script.disconnect).not.toHaveBeenCalled()
    },
  )

  it('refuses a wrong nonce, wrong generation, extra field or failed run without leaking', async () => {
    const bad: ReadonlyArray<() => Promise<DraftStageAck>> = [
      async () => ack('attached', OTHER),
      async () => ack('attached', NONCE, 2),
      async () => ({ ...ack('attached'), subscribers: 2 }) as DraftStageAck,
      async () => ({ ...ack('attached'), status: 'progress' }) as DraftStageAck,
      async () =>
        JSON.parse('{"nonce":"subscriber-aaaaaaaa","generation":"1","state":"attached"}'),
      async () => JSON.parse('{"nonce":"subscriber-aaaaaaaa","generation":1}'),
      async () => null as unknown as DraftStageAck,
      async () => {
        throw new Error('provider secret sk-live-123 at /srv/owner.ts')
      },
    ]
    for (const run of bad) {
      const disconnect = vi.fn(async () => undefined)
      const response = draftChannelResponse(start, run, disconnect)
      const { raw, frames } = await lines(response)
      expectStrictFrames(raw)
      expect(frames.map((frame) => frame.event)).toEqual([control('unavailable')])
      expect(raw).not.toMatch(/secret|srv|subscribers|provider/)
      expect(disconnect).not.toHaveBeenCalled()
    }
    expect(JSON.stringify(logs.warn.mock.calls)).not.toMatch(/sk-live|srv/)
  })

  it('answers an invalid command with a neutral end and never runs it', async () => {
    for (const bad of [
      { ...start, nonce: 'short' },
      { ...start, generation: 2 },
      { ...start, kind: 'disconnect' },
      { ...start, actor: 'someone' },
      JSON.parse('{"kind":"start"}'),
    ]) {
      const run = vi.fn(async () => ack('attached'))
      const disconnect = vi.fn(async () => undefined)
      const { raw, frames } = await lines(
        draftChannelResponse(bad as DraftCommand, run, disconnect),
      )
      expectStrictFrames(raw)
      expect(frames.map((frame) => frame.event)).toEqual([NEUTRAL])
      expect(run).not.toHaveBeenCalled()
      expect(disconnect).not.toHaveBeenCalled()
    }
  })

  it.each([
    [
      'extra field',
      JSON.parse('{"status":"progress","step":"writing","text":"Dear guest"}'),
    ],
    ['unknown step', JSON.parse('{"status":"progress","step":"answering"}')],
    ['terminal as progress', NEUTRAL],
    [
      'throwing getter',
      Object.defineProperty({ status: 'progress' }, 'step', {
        enumerable: true,
        get() {
          throw new Error('trace')
        },
      }),
    ],
  ])('fails closed on a malformed progress event (%s)', async (_name, event) => {
    const script = scripted()
    const response = draftChannelResponse(start, script.run, script.disconnect)
    await flush()
    script.gate.resolve(ack('attached'))
    await flush()
    expect(() => script.sink().progress(event as DraftProgress)).not.toThrow()
    expect(script.terminal(preview)).toBe(false)
    const { raw, frames } = await lines(response)
    expectStrictFrames(raw)
    expect(frames.map((frame) => frame.event)).toEqual([control('attached'), NEUTRAL])
    expect(raw).not.toMatch(/Dear guest|trace/)
    expect(script.disconnect).toHaveBeenCalledOnce()
  })

  it.each([
    ['another nonce', ack('in_progress', OTHER)],
    ['a later generation', ack('in_progress', NONCE, 2)],
    ['an attach state', ack('attached')],
    ['a refusal state', ack('unavailable')],
    ['an extra field', { ...ack('in_progress'), count: 2 }],
  ])('fails closed on a control from %s', async (_name, value) => {
    const script = scripted()
    const response = draftChannelResponse(start, script.run, script.disconnect)
    await flush()
    script.gate.resolve(ack('attached'))
    await flush()
    script.sink().control(value as DraftStageAck)
    const { frames } = await lines(response)
    expect(frames.map((frame) => frame.event)).toEqual([control('attached'), NEUTRAL])
    expect(script.disconnect).toHaveBeenCalledOnce()
  })

  it.each([
    ['extra field', { ...preview, providerMessage: 'rate limited' }],
    ['missing credential', { ...preview, credential: undefined }],
    ['unbounded text', { ...preview, text: 'x'.repeat(5_000) }],
    ['unrepresentable value', { ...preview, expiresAt: 10n }],
    ['end with a trace reason', { status: 'unavailable', reason: 'stack' }],
  ])('replaces a malformed terminal (%s) with a neutral end', async (_name, result) => {
    const script = scripted()
    const response = draftChannelResponse(start, script.run, script.disconnect)
    await flush()
    script.gate.resolve(ack('attached'))
    await flush()
    expect(script.terminal(result)).toBe(false)
    expect(script.terminal(preview)).toBe(false)
    const { raw, frames } = await lines(response)
    expectStrictFrames(raw)
    expect(frames.map((frame) => frame.event)).toEqual([control('attached'), NEUTRAL])
    expect(raw).not.toMatch(/rate limited|stack|xxxx/)
    expect(script.disconnect).toHaveBeenCalledOnce()
  })

  it('never buffers a terminal that arrives before the acknowledgement', async () => {
    const script = scripted()
    const response = draftChannelResponse(start, script.run, script.disconnect)
    await flush()
    expect(script.terminal(preview)).toBe(false)
    script.sink().close()
    script.gate.resolve(ack('attached'))
    const { raw, frames } = await lines(response)
    expect(frames.map((frame) => frame.event)).toEqual([control('unavailable')])
    expect(raw).not.toContain('charge')
    expect(script.disconnect).not.toHaveBeenCalled()
  })

  it('fails a super-early terminal closed and reports the still-attached channel', async () => {
    const script = scripted((sink) => {
      expect((sink.terminal as Terminal)(preview)).toBe(false)
    })
    const response = draftChannelResponse(start, script.run, script.disconnect)
    await flush()
    script.gate.resolve(ack('attached'))
    const { raw, frames } = await lines(response)
    expectStrictFrames(raw)
    expect(frames.map((frame) => frame.event)).toEqual([control('unavailable')])
    expect(script.terminal(preview)).toBe(false)
    expect(script.disconnect).toHaveBeenCalledOnce()
  })

  it('reports a browser that leaves while awaiting attachment exactly once', async () => {
    const browser = new AbortController()
    const script = scripted((sink) =>
      sink.progress({ status: 'progress', step: 'reading' }),
    )
    const response = draftChannelResponse(
      start,
      script.run,
      script.disconnect,
      browser.signal,
    )
    await flush()
    browser.abort()
    script.gate.resolve(ack('attached'))
    await flush()
    expect(script.terminal(preview)).toBe(false)
    script.sink().close()
    expect(await response.text()).toBe('')
    expect(script.disconnect).toHaveBeenCalledOnce()
  })

  it('does not report a leaving browser when nothing was attached', async () => {
    for (const state of ['unavailable', 'in_progress'] as const) {
      const browser = new AbortController()
      const script = scripted()
      draftChannelResponse(command('join'), script.run, script.disconnect, browser.signal)
      await flush()
      browser.abort()
      script.gate.resolve(ack(state))
      await flush()
      expect(script.disconnect).not.toHaveBeenCalled()
    }
    const aborted = AbortSignal.abort()
    const promote = scripted()
    const response = draftChannelResponse(
      command('promote'),
      promote.run,
      promote.disconnect,
      aborted,
    )
    promote.gate.resolve(ack('promoted'))
    expect(await response.text()).toBe('')
    expect(promote.run).toHaveBeenCalledOnce()
    expect(promote.disconnect).not.toHaveBeenCalled()
  })

  it('reports a reader cancel once, suppresses the terminal and ignores later aborts', async () => {
    const browser = new AbortController()
    const script = scripted()
    const response = draftChannelResponse(
      start,
      script.run,
      script.disconnect,
      browser.signal,
    )
    const read = reader(response)
    script.gate.resolve(ack('attached'))
    expect(await read.next()).toMatchObject({ sequence: 1, event: control('attached') })
    await read.stream.cancel()
    browser.abort()
    expect(script.terminal(preview)).toBe(false)
    script.sink().progress({ status: 'progress', step: 'checking' })
    script.sink().close()
    await flush()
    expect(script.disconnect).toHaveBeenCalledOnce()
  })

  it('keeps reporting quiet when disconnect itself fails', async () => {
    const browser = new AbortController()
    const script = scripted()
    script.disconnect.mockRejectedValueOnce(new Error('owner gone'))
    draftChannelResponse(start, script.run, script.disconnect, browser.signal)
    script.gate.resolve(ack('attached'))
    await flush()
    browser.abort()
    await flush()
    expect(script.disconnect).toHaveBeenCalledOnce()
    expect(JSON.stringify(logs.warn.mock.calls)).not.toContain('owner gone')
  })

  it('ends silently when the owner closes the channel without a terminal', async () => {
    const browser = new AbortController()
    const script = scripted()
    const response = draftChannelResponse(
      command('reattach'),
      script.run,
      script.disconnect,
      browser.signal,
    )
    await flush()
    script.gate.resolve(ack('attached', NONCE, 2))
    await flush()
    script.sink().progress({ status: 'progress', step: 'writing' })
    script.sink().close()
    browser.abort()
    expect(script.terminal(preview)).toBe(false)
    const { frames } = await lines(response)
    expect(frames.map((frame) => frame.event)).toEqual([
      control('attached', 2),
      { status: 'progress', step: 'writing' },
    ])
    expect(script.disconnect).not.toHaveBeenCalled()
  })

  it('bounds early events and later frames', async () => {
    const early = scripted((sink) => {
      for (let i = 0; i < DRAFT_CHANNEL_MAX_FRAMES + 1; i++)
        sink.progress({ status: 'progress', step: 'writing' })
    })
    const first = draftChannelResponse(start, early.run, early.disconnect)
    await flush()
    early.gate.resolve(ack('attached'))
    expect((await lines(first)).frames.map((frame) => frame.event)).toEqual([
      control('unavailable'),
    ])
    expect(early.disconnect).toHaveBeenCalledOnce()

    const late = scripted()
    const second = draftChannelResponse(start, late.run, late.disconnect)
    await flush()
    late.gate.resolve(ack('attached'))
    await flush()
    for (let i = 0; i < DRAFT_CHANNEL_MAX_FRAMES + 5; i++)
      late.sink().progress({ status: 'progress', step: 'writing' })
    const { raw, frames } = await lines(second)
    expectStrictFrames(raw)
    expect(frames).toHaveLength(DRAFT_CHANNEL_MAX_FRAMES)
    expect(frames.at(-1).event).toEqual(NEUTRAL)
    expect(late.terminal(preview)).toBe(false)
    expect(late.disconnect).toHaveBeenCalledOnce()
  })

  it('never throws into the owner from any sink call', async () => {
    const script = scripted()
    const response = draftChannelResponse(start, script.run, script.disconnect)
    await flush()
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error('trap')
        },
        ownKeys() {
          throw new Error('trap')
        },
      },
    )
    expect(() => script.sink().progress(hostile as DraftProgress)).not.toThrow()
    expect(() => script.sink().control(hostile as DraftStageAck)).not.toThrow()
    expect(() => script.terminal(hostile)).not.toThrow()
    script.gate.resolve(ack('attached'))
    expect((await lines(response)).frames.map((frame) => frame.event)).toEqual([
      control('unavailable'),
    ])
  })
})

describe('v3 draft channel against the real stage owner', () => {
  function owners() {
    const { clock, advance } = fakeClock()
    const owner = createDraftStageOwners<DraftTerminal, DraftProgress>({
      clock,
      end: (reason) => ({
        status: reason === 'cancelled' || reason === 'deferred' ? reason : 'unavailable',
        reason: reason === 'stale' ? 'changed' : reason,
      }),
      delivery: (result) =>
        result.status === 'writer_preview'
          ? 'writer'
          : result.status === 'local_preview'
            ? 'local'
            : null,
      progress: {
        awaitingClick: { status: 'progress', step: 'waiting' },
        templateChoice: { status: 'progress', step: 'template_choice' },
      },
    })
    return { owner, advance }
  }

  it('streams attachment, progress and the checked preview from a started owner', async () => {
    const { owner } = owners()
    const finish = deferred<DraftTerminal>()
    const outcome = vi.fn()
    const disconnect = vi.fn(async () => undefined)
    const response = draftChannelResponse(
      start,
      (sink) =>
        owner.start({
          key: 'request-key',
          scope: 'scope',
          lane: 'interactive',
          deadlineEpochMillis: T0 + 60_000,
          nonce: NONCE,
          sink,
          revalidate: async () => true,
          onOutcome: outcome,
          produce: async (control) => {
            control.progress({ status: 'progress', step: 'reading' })
            return finish.promise
          },
        }),
      disconnect,
    )
    await flush()
    finish.resolve(preview)
    const { raw, frames } = await lines(response)
    expectStrictFrames(raw)
    expect(frames.map((frame) => frame.event)).toEqual([
      control('attached'),
      { status: 'progress', step: 'reading' },
      preview,
    ])
    expect(outcome).toHaveBeenCalledWith(
      expect.objectContaining({ endState: 'delivered_writer' }),
    )
    expect(disconnect).not.toHaveBeenCalled()
  })

  it('routes a reader cancel to the owner as a disconnect, not a cancellation', async () => {
    const { owner, advance } = owners()
    const finish = deferred<DraftTerminal>()
    const outcome = vi.fn()
    const disconnect = vi.fn(() =>
      owner.command('request-key', 'scope', {
        kind: 'disconnect',
        nonce: NONCE,
        generation: 1,
      }),
    )
    const response = draftChannelResponse(
      start,
      (sink) =>
        owner.start({
          key: 'request-key',
          scope: 'scope',
          lane: 'interactive',
          deadlineEpochMillis: T0 + 60_000,
          nonce: NONCE,
          sink,
          revalidate: async () => true,
          onOutcome: outcome,
          produce: () => finish.promise,
        }),
      disconnect,
    )
    const read = reader(response)
    expect(await read.next()).toMatchObject({ event: control('attached') })
    await read.stream.cancel()
    await flush()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(await disconnect.mock.results[0]?.value).toEqual(ack('detached'))
    await advance(4_000)
    finish.resolve(preview)
    await flush()
    expect(outcome).toHaveBeenCalledWith(
      expect.objectContaining({ endState: 'unavailable' }),
    )
  })
})
