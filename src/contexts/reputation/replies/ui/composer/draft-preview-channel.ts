import {
  draftCommandSchema,
  draftStreamFrameSchema,
  type DraftAttachment,
  type DraftCommand,
  type DraftControl,
  type DraftEvent,
  type DraftPreview,
} from '#/shared/reply/draft-session'

/**
 * Browser side of the v3 draft channel. One attachment stream per subscriber,
 * plus small control POSTs to the same transport. Every answer is no-store
 * NDJSON of strict `{v:3,sequence,event}` frames. Nothing here retries.
 */
export type DraftPreviewTransport = (
  command: DraftCommand,
  signal: AbortSignal,
) => Promise<Response>
export type DraftPreviewChannel = Readonly<{
  done: Promise<void>
  promote: () => Promise<DraftControl>
  chooseTemplate: () => Promise<DraftControl>
  cancel: () => Promise<void>
}>
export type DraftChannelFailure =
  | 'unavailable'
  | 'malformed'
  | 'mismatch'
  | 'incomplete'
  | 'too_large'
  | 'closed'
  | 'cancelled'
  | 'no_offer'
  | 'invalid_command'

/** Carries a fixed code only: never server bytes, provider text or a cause. */
export class DraftChannelError extends Error {
  readonly code: DraftChannelFailure
  constructor(code: DraftChannelFailure) {
    super(`Draft channel ${code}`)
    this.name = 'DraftChannelError'
    this.code = code
  }
}

const MAX_FRAME_BYTES = 64 * 1024
const MAX_TOTAL_BYTES = 256 * 1024
const MAX_FRAMES = 64
const DETACH_TIMEOUT_MS = 10_000
const LF = 0x0a
type ControlState = DraftControl['state']
type ControlKind = 'promote' | 'choose_template' | 'detach'
const ATTACH_KINDS: ReadonlySet<DraftCommand['kind']> = new Set([
  'start',
  'join',
  'reattach',
])
const OPENING: Readonly<Record<DraftCommand['kind'], ReadonlySet<ControlState>>> = {
  start: new Set(['attached', 'in_progress', 'unavailable']),
  join: new Set(['attached', 'in_progress', 'unavailable']),
  reattach: new Set(['attached', 'in_progress', 'unavailable']),
  promote: new Set(['promoted', 'in_progress', 'unavailable']),
  choose_template: new Set(['in_progress', 'unavailable']),
  detach: new Set(['detached', 'unavailable']),
}
const REPEATABLE: ReadonlySet<ControlState> = new Set([
  'attached',
  'promoted',
  'template_available',
  'in_progress',
])
const fail = (code: DraftChannelFailure) => new DraftChannelError(code)
const ignore = () => undefined

function assertChannelResponse(response: Response): ReadableStream<Uint8Array> {
  const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  const cache =
    response.headers
      .get('cache-control')
      ?.toLowerCase()
      .split(',')
      .map((part) => part.trim()) ?? []
  if (
    response.status !== 200 ||
    !response.body ||
    type !== 'application/x-ndjson' ||
    !cache.includes('no-store')
  )
    throw fail('unavailable')
  return response.body
}

function decodeFrame(bytes: Uint8Array): unknown {
  let line: string
  try {
    line = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw fail('malformed')
  }
  if (!line || line !== line.trim()) throw fail('malformed')
  try {
    return JSON.parse(line)
  } catch {
    throw fail('malformed')
  }
}

const sameTarget = (a: DraftCommand['target'], b: DraftCommand['target']) =>
  a.kind === b.kind &&
  (a.kind !== 'explicit' || (b.kind === 'explicit' && a.tag === b.tag))

export function assertPreviewFits(preview: DraftPreview, command: DraftCommand): void {
  const fits =
    preview.replyInputVersion === command.replyInputVersion &&
    preview.voiceVersion === command.voiceVersion &&
    preview.profileVersion === command.profileVersion &&
    preview.catalogueVersion === command.catalogueVersion &&
    sameTarget(preview.target, command.target) &&
    (command.targetTag === null || preview.languageTag === command.targetTag) &&
    (command.override === undefined || preview.scenario === command.override) &&
    preview.expiresAt > Date.now()
  if (!fits) throw fail('mismatch')
}

type Verdict = Readonly<{ event: DraftEvent; final: boolean }>
/** Sequence, subscriber and phase rules for one command's answer. */
function createJudge(command: DraftCommand) {
  let expected = 1
  let phase: 'opening' | 'attached' | 'settled' = 'opening'
  const judgeControl = (
    event: DraftControl,
    allowed: ReadonlySet<ControlState>,
  ): void => {
    if (event.nonce !== command.nonce || event.generation !== command.generation)
      throw fail('mismatch')
    if (!allowed.has(event.state)) throw fail('mismatch')
  }
  const judge = (raw: unknown): Verdict => {
    const frame = draftStreamFrameSchema.safeParse(raw)
    if (!frame.success || frame.data.sequence !== expected || phase === 'settled')
      throw fail('malformed')
    expected += 1
    const { event } = frame.data
    if (phase === 'opening') {
      if (event.status !== 'control') throw fail('malformed')
      judgeControl(event, OPENING[command.kind])
      phase =
        ATTACH_KINDS.has(command.kind) && event.state === 'attached'
          ? 'attached'
          : 'settled'
      return { event, final: phase === 'settled' }
    }
    if (event.status === 'progress') return { event, final: false }
    if (event.status === 'control') {
      judgeControl(event, REPEATABLE)
      return { event, final: false }
    }
    if (event.status === 'writer_preview' || event.status === 'local_preview')
      assertPreviewFits(event, command)
    phase = 'settled'
    return { event, final: true }
  }
  return { judge, settled: () => phase === 'settled' }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const joined = new Uint8Array(a.byteLength + b.byteLength)
  joined.set(a)
  joined.set(b, a.byteLength)
  return joined
}

/** Splits complete LF-terminated lines off `pending`; returns the remainder. */
function drainLines(
  pending: Uint8Array,
  onLine: (bytes: Uint8Array) => void,
): Uint8Array {
  let from = 0
  for (let end = pending.indexOf(LF); end >= 0; end = pending.indexOf(LF, from)) {
    if (end - from > MAX_FRAME_BYTES) throw fail('too_large')
    onLine(pending.subarray(from, end))
    from = end + 1
  }
  return pending.slice(from)
}

async function readLines(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onLine: (bytes: Uint8Array) => void,
): Promise<void> {
  const reader = body.getReader()
  const stop = () => void reader.cancel().catch(ignore)
  signal.addEventListener('abort', stop, { once: true })
  let pending: Uint8Array = new Uint8Array(0)
  let total = 0
  let frames = 0
  const counted = (bytes: Uint8Array) => {
    frames += 1
    if (frames > MAX_FRAMES) throw fail('too_large')
    if (!signal.aborted) onLine(bytes)
  }
  try {
    while (!signal.aborted) {
      const chunk = await reader.read()
      if (chunk.done) break
      if (!ArrayBuffer.isView(chunk.value)) throw fail('malformed')
      total += chunk.value.byteLength
      if (total > MAX_TOTAL_BYTES) throw fail('too_large')
      pending = drainLines(concat(pending, chunk.value), counted)
      if (pending.byteLength > MAX_FRAME_BYTES) throw fail('too_large')
    }
    if (!signal.aborted && pending.byteLength > 0) throw fail('incomplete')
  } catch (error) {
    if (signal.aborted) return
    throw error instanceof DraftChannelError ? error : fail('unavailable')
  } finally {
    signal.removeEventListener('abort', stop)
    await reader.cancel().catch(ignore)
    reader.releaseLock()
  }
}

/**
 * Reads one command's answer. Progress and repeated controls are delivered as
 * they arrive; the final event (a terminal, or the sole control answer) only
 * after a clean end with no late frame or pending bytes. Abort ends quietly.
 */
export async function readDraftChannel(
  response: Response,
  signal: AbortSignal,
  command: DraftCommand,
  receive: (event: DraftEvent) => void,
): Promise<void> {
  if (signal.aborted) {
    void response.body?.cancel().catch(ignore)
    return
  }
  const body = assertChannelResponse(response)
  const { judge, settled } = createJudge(command)
  let held: DraftEvent | undefined
  await readLines(body, signal, (bytes) => {
    const verdict = judge(decodeFrame(bytes))
    if (verdict.final) held = verdict.event
    else receive(verdict.event)
  })
  if (signal.aborted) return
  if (!settled() || !held) throw fail('incomplete')
  receive(held)
}

function commandFor(attach: DraftAttachment, kind: ControlKind): DraftCommand {
  const { kind: _attachKind, ...session } = attach
  return kind === 'choose_template'
    ? { ...session, kind, position: 0 }
    : { ...session, kind }
}

async function sendControl(
  transport: DraftPreviewTransport,
  command: DraftCommand,
  signal: AbortSignal,
): Promise<DraftControl> {
  let ack: DraftControl | undefined
  try {
    const response = await transport(command, signal)
    await readDraftChannel(response, signal, command, (event) => {
      if (event.status === 'control') ack = event
    })
  } catch (error) {
    if (signal.aborted) throw fail('cancelled')
    throw error instanceof DraftChannelError ? error : fail('unavailable')
  }
  if (!ack) throw fail(signal.aborted ? 'cancelled' : 'incomplete')
  return ack
}

function parseAttachment(attach: DraftAttachment): DraftAttachment {
  const parsed = draftCommandSchema.safeParse(attach)
  if (!parsed.success || !ATTACH_KINDS.has(parsed.data.kind))
    throw fail('invalid_command')
  return parsed.data as DraftAttachment
}

/**
 * Opens one subscriber attachment. Throws `invalid_command` synchronously for a
 * command the shared schema refuses. `done` resolves on a clean answer or on
 * cancel and rejects with a `DraftChannelError` otherwise.
 */
export function openDraftPreviewChannel(
  transport: DraftPreviewTransport,
  attach: DraftAttachment,
  receive: (event: DraftEvent) => void,
): DraftPreviewChannel {
  const command = parseAttachment(attach)
  const stream = new AbortController()
  const controls = new AbortController()
  const acks = new Map<ControlKind, Promise<DraftControl>>()
  const state = { cancelled: false, closed: false, finished: false, offered: false }
  let detaching: Promise<void> | undefined

  const forward = (event: DraftEvent) => {
    if (state.cancelled) return
    if (event.status === 'control' && event.state === 'template_available')
      state.offered = true
    receive(event)
  }
  const run = async () => {
    try {
      const response = await transport(command, stream.signal)
      await readDraftChannel(response, stream.signal, command, forward)
      state.finished = !state.cancelled
    } catch (error) {
      if (state.cancelled) return
      throw error instanceof DraftChannelError ? error : fail('unavailable')
    } finally {
      state.closed = true
    }
  }
  const control = (kind: 'promote' | 'choose_template'): Promise<DraftControl> => {
    if (state.cancelled) return Promise.reject(fail('cancelled'))
    if (state.closed) return Promise.reject(fail('closed'))
    if (kind === 'choose_template' && !state.offered)
      return Promise.reject(fail('no_offer'))
    const existing = acks.get(kind)
    if (existing) return existing
    const sending = sendControl(transport, commandFor(command, kind), controls.signal)
    acks.set(kind, sending)
    sending.catch(() => acks.delete(kind))
    return sending
  }
  const cancel = (): Promise<void> => {
    if (detaching) return detaching
    state.cancelled = true
    detaching = state.finished
      ? Promise.resolve()
      : sendControl(
          transport,
          commandFor(command, 'detach'),
          AbortSignal.timeout(DETACH_TIMEOUT_MS),
        ).then(ignore, ignore)
    stream.abort()
    controls.abort()
    return detaching
  }
  return {
    done: run(),
    promote: () => control('promote'),
    chooseTemplate: () => control('choose_template'),
    cancel,
  }
}
