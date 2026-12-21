import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  draftCommandSchema,
  draftStreamFrameSchema,
  type DraftAttachment,
  type DraftCommand,
  type DraftEvent,
} from '#/shared/reply/draft-session'
import {
  DraftChannelError,
  openDraftPreviewChannel,
  readDraftChannel,
  type DraftPreviewTransport,
} from './draft-preview-channel'

const uuid = '63c14fbc-9c55-47d8-a906-72a85754cc51'
const nonce = 'Nn0nce_subscriber-01'
const start = {
  v: 3,
  kind: 'start',
  propertyId: uuid,
  reviewId: uuid,
  expectedReply: null,
  observedCycle: null,
  requestKey: uuid,
  replyInputVersion: uuid,
  voiceVersion: '1'.repeat(64),
  profileVersion: '2'.repeat(64),
  catalogueVersion: '3'.repeat(64),
  target: { kind: 'review_language' },
  targetTag: null,
  nonce,
  generation: 1,
  preparation: 'explicit',
  trigger: 'draft',
} as const satisfies DraftAttachment
const reattach = { ...start, kind: 'reattach', generation: 2 } as const
const control = (state: string, generation = 1) => ({
  status: 'control',
  nonce,
  generation,
  state,
})
const progress = (step: string) => ({ status: 'progress', step })
const preview = {
  status: 'writer_preview',
  scenario: 'money',
  text: 'Здравейте, благодарим ви за отзива.',
  target: { kind: 'review_language' },
  languageTag: 'bg-Cyrl',
  guestLanguage: 'bg-Cyrl',
  overrides: [],
  credential: 'rv1.writer-preview-v1.opaque',
  expiresAt: Date.now() + 600_000,
  voiceVersion: start.voiceVersion,
  profileVersion: start.profileVersion,
  catalogueVersion: start.catalogueVersion,
  replyInputVersion: uuid,
}
const lines = (...events: unknown[]) =>
  events
    .map((event, i) => `${JSON.stringify({ v: 3, sequence: i + 1, event })}\n`)
    .join('')
const headers = {
  'Content-Type': 'application/x-ndjson; charset=utf-8',
  'Cache-Control': 'private, no-store, max-age=0',
}
function ndjson(
  body: string | Uint8Array,
  cuts: readonly number[] = [],
  init: ResponseInit = {},
) {
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body
  const edges = [0, ...cuts, bytes.byteLength]
  return new Response(
    new ReadableStream<Uint8Array>({
      start(stream) {
        for (let i = 1; i < edges.length; i++)
          stream.enqueue(bytes.slice(edges[i - 1], edges[i]))
        stream.close()
      },
    }),
    { headers, ...init },
  )
}
function live() {
  let feed!: ReadableStreamDefaultController<Uint8Array>
  const cancel = vi.fn()
  const response = new Response(
    new ReadableStream<Uint8Array>({ start: (c) => void (feed = c), cancel }),
    { headers },
  )
  const push = (text: string) => feed.enqueue(new TextEncoder().encode(text))
  return { response, push, close: () => feed.close(), cancel }
}
const read = (response: Response, command: DraftCommand = start) => {
  const receive = vi.fn<(event: DraftEvent) => void>()
  const result = readDraftChannel(
    response,
    new AbortController().signal,
    command,
    receive,
  )
  return { receive, result }
}
const failure = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(DraftChannelError)
  return error as DraftChannelError
}

afterEach(() => vi.useRealTimers())

describe('readDraftChannel: strict v3 frames', () => {
  it('fixtures satisfy the shared browser contract', () => {
    expect(draftCommandSchema.parse(start)).toEqual(start)
    expect(draftCommandSchema.parse(reattach)).toEqual(reattach)
    expect(
      draftStreamFrameSchema.parse({ v: 3, sequence: 1, event: preview }).event,
    ).toEqual(preview)
  })

  it('delivers attachment, repeated progress and repair writing, then one preview after a clean end', async () => {
    const events = [
      control('attached'),
      progress('reading'),
      progress('reading'),
      progress('writing'),
      progress('checking'),
      progress('writing'),
      control('promoted'),
      progress('checking'),
      preview,
    ]
    const { receive, result } = read(ndjson(lines(...events)))
    await result
    expect(receive.mock.calls.map(([event]) => event)).toEqual(events)
  })

  it('reassembles UTF-8 split at every byte of the stream', async () => {
    const bytes = new TextEncoder().encode(lines(control('attached'), preview))
    for (let cut = 1; cut < bytes.byteLength; cut += 7) {
      const { receive, result } = read(
        ndjson(bytes, [cut, Math.min(cut + 1, bytes.byteLength)]),
      )
      await result
      expect(receive).toHaveBeenLastCalledWith(preview)
    }
    const oneByOne = Array.from({ length: bytes.byteLength - 1 }, (_, i) => i + 1)
    const { receive, result } = read(ndjson(bytes, oneByOne))
    await result
    expect(receive).toHaveBeenCalledTimes(2)
  })

  it.each(['in_progress', 'unavailable'])(
    'accepts %s as the sole attach answer',
    async (state) => {
      const { receive, result } = read(ndjson(lines(control(state))))
      await result
      expect(receive.mock.calls).toEqual([[control(state)]])
      expect(
        (await failure(read(ndjson(lines(control(state), progress('reading')))).result))
          .code,
      ).toBe('malformed')
    },
  )

  it('accepts ends without a preview, including deferred with a retry time', async () => {
    const end = { status: 'deferred', reason: 'deferred', retryAt: 1_900_000_000_000 }
    const { receive, result } = read(ndjson(lines(control('attached'), end)))
    await result
    expect(receive).toHaveBeenLastCalledWith(end)
  })

  it.each([
    [
      'promote',
      ['promoted', 'in_progress', 'unavailable'],
      ['detached', 'attached', 'template_available'],
    ],
    [
      'choose_template',
      ['in_progress', 'unavailable'],
      ['promoted', 'attached', 'detached'],
    ],
    ['detach', ['detached', 'unavailable'], ['promoted', 'attached', 'in_progress']],
  ] as const)(
    'a %s answer is exactly one fitting control frame',
    async (kind, good, bad) => {
      const command = {
        ...start,
        kind,
        ...(kind === 'choose_template' ? { position: 0 } : {}),
      } as DraftCommand
      for (const state of good) {
        const { receive, result } = read(ndjson(lines(control(state))), command)
        await result
        expect(receive.mock.calls).toEqual([[control(state)]])
      }
      for (const state of bad) {
        expect(
          (await failure(read(ndjson(lines(control(state))), command).result)).code,
        ).toBe('mismatch')
      }
      const twice = lines(control(good[0]), control(good[0]))
      expect((await failure(read(ndjson(twice), command).result)).code).toBe('malformed')
      expect(
        (await failure(read(ndjson(lines(progress('reading'))), command).result)).code,
      ).toBe('malformed')
    },
  )
})

describe('readDraftChannel: rejects before showing a preview', () => {
  const attached = lines(control('attached'))
  const after = (event: unknown) =>
    `${attached}${JSON.stringify({ v: 3, sequence: 2, event })}\n`
  const cases: ReadonlyArray<readonly [string, string | Uint8Array, string]> = [
    ['not JSON', 'SECRET-WORDS\n', 'malformed'],
    ['a blank line', `${attached}\n`, 'malformed'],
    ['CRLF', attached.replaceAll('\n', '\r\n'), 'malformed'],
    ['a byte-order mark', `\uFEFF${attached}`, 'malformed'],
    [
      'invalid UTF-8',
      new Uint8Array([...new TextEncoder().encode(attached), 0xff, 0x0a]),
      'malformed',
    ],
    [
      'an unknown version',
      `{"v":2,"sequence":1,"event":${JSON.stringify(control('attached'))}}\n`,
      'malformed',
    ],
    [
      'an extra frame field',
      `{"v":3,"sequence":1,"trace":"x","event":${JSON.stringify(control('attached'))}}\n`,
      'malformed',
    ],
    ['an unknown status', after({ status: 'done', text: 'SECRET-WORDS' }), 'malformed'],
    ['a leaked field', after({ ...preview, decisionId: 'SECRET-WORDS' }), 'malformed'],
    [
      'a bad credential',
      after({ ...preview, credential: 'raw.SECRET-WORDS' }),
      'malformed',
    ],
    [
      'a sequence starting at 2',
      `{"v":3,"sequence":2,"event":${JSON.stringify(control('attached'))}}\n`,
      'malformed',
    ],
    ['a repeated sequence', `${attached}${attached}`, 'malformed'],
    ['progress before attachment', lines(progress('reading')), 'malformed'],
    ['a preview before attachment', lines(preview), 'malformed'],
    [
      'a foreign nonce',
      lines({ ...control('attached'), nonce: 'Other_subscriber_99' }),
      'mismatch',
    ],
    ['an older generation', lines(control('attached', 2)), 'mismatch'],
    ['a stream detach', after(control('detached')), 'mismatch'],
    [
      'another reply input',
      after({ ...preview, replyInputVersion: '73c14fbc-9c55-47d8-a906-72a85754cc51' }),
      'mismatch',
    ],
    ['another voice', after({ ...preview, voiceVersion: '4'.repeat(64) }), 'mismatch'],
    [
      'another profile',
      after({ ...preview, profileVersion: '4'.repeat(64) }),
      'mismatch',
    ],
    [
      'another catalogue',
      after({ ...preview, catalogueVersion: '4'.repeat(64) }),
      'mismatch',
    ],
    [
      'another target',
      after({ ...preview, target: { kind: 'property_default' } }),
      'mismatch',
    ],
    ['an expired preview', after({ ...preview, expiresAt: 1 }), 'mismatch'],
    [
      'two terminals',
      `${after(preview)}${JSON.stringify({ v: 3, sequence: 3, event: preview })}\n`,
      'malformed',
    ],
    [
      'a late progress frame',
      `${after(preview)}${JSON.stringify({ v: 3, sequence: 3, event: progress('writing') })}\n`,
      'malformed',
    ],
    ['a pending fragment', after(preview).slice(0, -1), 'incomplete'],
    [
      'an end without a terminal',
      lines(control('attached'), progress('writing')),
      'incomplete',
    ],
    ['an empty body', '', 'incomplete'],
    ['an oversized line', `${attached}${'x'.repeat(70_000)}`, 'too_large'],
    [
      'too many frames',
      lines(
        control('attached'),
        ...Array.from({ length: 70 }, () => progress('writing')),
      ),
      'too_large',
    ],
  ]
  it.each(cases)('%s', async (_, body, code) => {
    const { receive, result } = read(ndjson(body))
    const error = await failure(result)
    expect(error.code).toBe(code)
    expect(error.message).not.toContain('SECRET')
    expect(error.cause).toBeUndefined()
    expect(receive.mock.calls.some(([event]) => event.status.endsWith('preview'))).toBe(
      false,
    )
  })

  it('checks the requested language and override', async () => {
    const tagged = {
      ...start,
      target: { kind: 'property_default' },
      targetTag: 'en-Latn',
    } as const
    const defaultPreview = { ...preview, target: { kind: 'property_default' } }
    const wrongTag = lines(control('attached'), defaultPreview)
    expect((await failure(read(ndjson(wrongTag), tagged).result)).code).toBe('mismatch')
    const okTag = lines(control('attached'), {
      ...defaultPreview,
      languageTag: 'en-Latn',
      guestLanguage: null,
    })
    await read(ndjson(okTag), tagged).result
    const override = { ...start, trigger: 'override', override: 'complaint' } as const
    expect(
      (await failure(read(ndjson(lines(control('attached'), preview)), override).result))
        .code,
    ).toBe('mismatch')
    await read(
      ndjson(lines(control('attached'), { ...preview, scenario: 'complaint' })),
      override,
    ).result
  })

  it.each([
    ['a server error', { status: 503 }],
    ['a cacheable answer', { headers: { 'Content-Type': headers['Content-Type'] } }],
    [
      'another media type',
      { headers: { ...headers, 'Content-Type': 'application/json' } },
    ],
  ] as const)('refuses %s without reading it', async (_, init) => {
    const { receive, result } = read(ndjson(lines(control('attached')), [], init))
    expect((await failure(result)).code).toBe('unavailable')
    expect(receive).not.toHaveBeenCalled()
  })

  it('stops delivering the moment its signal aborts and cancels the body', async () => {
    const stream = live()
    const abort = new AbortController()
    const receive = vi.fn((event: DraftEvent) => {
      if (event.status === 'progress') abort.abort()
    })
    const result = readDraftChannel(stream.response, abort.signal, start, receive)
    stream.push(lines(control('attached'), progress('reading'), progress('writing')))
    await result
    expect(receive).toHaveBeenCalledTimes(2)
    expect(stream.cancel).toHaveBeenCalled()
  })
})

function harness(attach: DraftAttachment = start) {
  const calls: Array<{ command: DraftCommand; signal: AbortSignal }> = []
  const answers = new Map<string, () => Promise<Response>>([
    ['detach', async () => ndjson(lines(control('detached', attach.generation)))],
  ])
  const transport = vi.fn<DraftPreviewTransport>((command, signal) => {
    calls.push({ command, signal })
    const answer = answers.get(command.kind)
    if (answer) return answer()
    return new Promise<Response>((_, reject) =>
      signal.addEventListener('abort', () =>
        reject(new DOMException('Aborted', 'AbortError')),
      ),
    )
  })
  const receive = vi.fn<(event: DraftEvent) => void>()
  const open = () => openDraftPreviewChannel(transport, attach, receive)
  return { calls, answers, transport, receive, open }
}
const identity = ({
  kind: _kind,
  position: _position,
  ...rest
}: DraftCommand & { position?: number }) => rest

describe('openDraftPreviewChannel', () => {
  it('opens one attachment and resolves after its terminal', async () => {
    const h = harness()
    h.answers.set('start', async () =>
      ndjson(lines(control('attached'), progress('writing'), preview)),
    )
    await h.open().done
    expect(h.calls.map((c) => c.command)).toEqual([start])
    expect(h.receive).toHaveBeenLastCalledWith(preview)
  })

  it('cancels while waiting for the attachment: detach first, then abort, no callbacks', async () => {
    const h = harness()
    const channel = h.open()
    const cancelling = channel.cancel()
    expect(h.calls.map((c) => c.command.kind)).toEqual(['start', 'detach'])
    expect(identity(h.calls[1]!.command)).toEqual(identity(start))
    expect(h.calls[0]!.signal.aborted).toBe(true)
    expect(h.calls[1]!.signal.aborted).toBe(false)
    await channel.done
    expect(channel.cancel()).toBe(cancelling)
    expect(h.receive).not.toHaveBeenCalled()
    expect((await failure(channel.promote())).code).toBe('cancelled')
  })

  it('drops frames received after cancellation and resolves cancel without an acknowledgement', async () => {
    const h = harness()
    const stream = live()
    h.answers.set('start', async () => stream.response)
    h.answers.set('detach', () => Promise.reject(new Error('network SECRET')))
    const channel = h.open()
    stream.push(lines(control('attached')))
    await vi.waitFor(() => expect(h.receive).toHaveBeenCalledOnce())
    stream.push(
      lines(progress('reading'), preview).replace('"sequence":1', '"sequence":2'),
    )
    const cancelling = channel.cancel()
    await expect(cancelling).resolves.toBeUndefined()
    await expect(channel.done).resolves.toBeUndefined()
    expect(h.receive).toHaveBeenCalledOnce()
    expect(stream.cancel).toHaveBeenCalled()
  })

  it('a transport that ignores the abort still cannot deliver after cancel', async () => {
    const h = harness()
    let release!: (response: Response) => void
    h.answers.set('start', () => new Promise((resolve) => (release = resolve)))
    h.answers.set('detach', async () => ndjson(lines(control('detached'))))
    const channel = h.open()
    await channel.cancel()
    release(ndjson(lines(control('attached'), preview)))
    await channel.done
    expect(h.receive).not.toHaveBeenCalled()
  })

  it('promotes once for repeated clicks, even before the attachment arrives', async () => {
    const h = harness()
    h.answers.set('promote', async () => ndjson(lines(control('promoted'))))
    const channel = h.open()
    const [first, second] = await Promise.all([channel.promote(), channel.promote()])
    expect(first).toEqual(control('promoted'))
    expect(second).toBe(first)
    expect(await channel.promote()).toBe(first)
    expect(h.calls.filter((c) => c.command.kind === 'promote')).toHaveLength(1)
    expect(h.calls[1]!.command).toEqual({ ...start, kind: 'promote' })
    expect(h.receive).not.toHaveBeenCalled()
  })

  it('a failed promote can be clicked again but never resends by itself', async () => {
    const h = harness()
    h.answers.set('promote', async () => new Response('', { status: 503 }))
    const channel = h.open()
    expect((await failure(channel.promote())).code).toBe('unavailable')
    h.answers.set('promote', async () => ndjson(lines(control('in_progress'))))
    expect(await channel.promote()).toEqual(control('in_progress'))
    expect(h.transport).toHaveBeenCalledTimes(3)
  })

  it('chooses the template only on a live offer, at position zero', async () => {
    const h = harness()
    const stream = live()
    h.answers.set('start', async () => stream.response)
    h.answers.set('choose_template', async () => ndjson(lines(control('in_progress'))))
    const channel = h.open()
    expect((await failure(channel.chooseTemplate())).code).toBe('no_offer')
    stream.push(
      lines(
        control('attached'),
        progress('template_choice'),
        control('template_available'),
      ),
    )
    await vi.waitFor(() => expect(h.receive).toHaveBeenCalledTimes(3))
    expect(await channel.chooseTemplate()).toEqual(control('in_progress'))
    expect(h.calls.at(-1)!.command).toEqual({
      ...start,
      kind: 'choose_template',
      position: 0,
    })
    const local = {
      ...preview,
      status: 'local_preview',
      credential: 'rv1.local-preview-v1.opaque',
      reason: 'short_phrase',
      scenario: 'money',
      overrides: [],
    }
    stream.push(JSON.stringify({ v: 3, sequence: 4, event: local }) + '\n')
    stream.close()
    await channel.done
    expect(h.receive).toHaveBeenLastCalledWith(local)
  })

  it('an unavailable attachment ends cleanly; later actions send nothing', async () => {
    const h = harness()
    h.answers.set('start', async () => ndjson(lines(control('unavailable'))))
    const channel = h.open()
    await channel.done
    expect(h.receive.mock.calls).toEqual([[control('unavailable')]])
    expect((await failure(channel.promote())).code).toBe('closed')
    await channel.cancel()
    expect(h.calls.map((c) => c.command.kind)).toEqual(['start'])
  })

  it('reattaches with the next generation and refuses the retired one', async () => {
    const h = harness(reattach)
    h.answers.set('reattach', async () => ndjson(lines(control('attached', 2), preview)))
    h.answers.set('promote', async () => ndjson(lines(control('promoted', 2))))
    const channel = h.open()
    await channel.done
    expect(h.receive).toHaveBeenLastCalledWith(preview)
    const stale = harness(reattach)
    stale.answers.set('reattach', async () => ndjson(lines(control('attached', 1))))
    expect((await failure(stale.open().done)).code).toBe('mismatch')
    const retry = harness(reattach)
    retry.answers.set('promote', async () => ndjson(lines(control('promoted', 2))))
    expect(await retry.open().promote()).toEqual(control('promoted', 2))
    expect(retry.calls[1]!.command).toEqual({ ...reattach, kind: 'promote' })
  })

  it('reports a generic failure, never the transport message, and does not retry', async () => {
    const h = harness()
    h.answers.set('start', () => Promise.reject(new Error('fetch failed: SECRET token')))
    const error = await failure(h.open().done)
    expect(error.code).toBe('unavailable')
    expect(String(error.message)).not.toContain('SECRET')
    expect(h.transport).toHaveBeenCalledOnce()
  })

  it('sends detach on cancel after a broken stream, but not after a clean terminal', async () => {
    const broken = harness()
    broken.answers.set('start', async () => ndjson('garbage\n'))
    const channel = broken.open()
    await failure(channel.done)
    await channel.cancel()
    expect(broken.calls.map((c) => c.command.kind)).toEqual(['start', 'detach'])
    const clean = harness()
    clean.answers.set('start', async () => ndjson(lines(control('attached'), preview)))
    const finished = clean.open()
    await finished.done
    await finished.cancel()
    expect(clean.calls.map((c) => c.command.kind)).toEqual(['start'])
  })

  it('refuses a command that is not a valid attachment before any request', () => {
    const h = harness({ ...start, kind: 'promote' } as unknown as DraftAttachment)
    expect(() => h.open()).toThrow(DraftChannelError)
    const bad = harness({ ...start, nonce: 'short' })
    expect(() => bad.open()).toThrow(DraftChannelError)
    expect(h.transport).not.toHaveBeenCalled()
    expect(bad.transport).not.toHaveBeenCalled()
  })
})
