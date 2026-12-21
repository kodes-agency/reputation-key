/**
 * The v3 browser channel for one draft command (design D, "Browser messages and
 * subscriber commands"). It turns a single owner subscription into strict
 * `{v:3,sequence,event}` NDJSON. Every frame is a freshly parsed object; anything
 * wrong becomes a neutral `unavailable`. The first frame is always the matching
 * control acknowledgement. Only an `attached` attachment stays open, for
 * progress and repeated controls until exactly one terminal. A terminal is never
 * held back for later or for a reconnection, and a lost browser is reported to
 * the owner as a disconnect, never as a cancellation of paid work.
 */
import { z } from 'zod/v4'
import { getLogger } from '#/shared/observability/logger'
import {
  draftCommandSchema,
  draftEventSchema,
  draftStreamFrameSchema,
  draftTerminalSchema,
  type DraftCommand,
  type DraftEvent,
  type DraftProgress,
  type DraftTerminal,
} from '#/shared/reply/draft-session'
import type { DraftStageAck, DraftStageSink } from '../reply/draft-stage-contract.server'

/** Frames per response, including the first control and the terminal. */
export const DRAFT_CHANNEL_MAX_FRAMES = 32
const MAX_FRAME_BYTES = 65_536

type State = DraftStageAck['state']
type Kind = DraftCommand['kind']
type Run = (sink: DraftStageSink<DraftTerminal, DraftProgress>) => Promise<DraftStageAck>

/** The owner learns from `false` that this channel did not show the terminal. */
export type DraftChannelSink = Omit<
  DraftStageSink<DraftTerminal, DraftProgress>,
  'terminal'
> &
  Readonly<{ terminal(result: DraftTerminal): false | undefined }>

const STATES = [
  'attached',
  'promoted',
  'detached',
  'template_available',
  'in_progress',
  'unavailable',
] as const satisfies ReadonlyArray<State>
const ackSchema = z.strictObject({
  nonce: z.string(),
  generation: z.int().positive(),
  state: z.enum(STATES),
})
const ATTACHMENT: ReadonlySet<State> = new Set(['attached', 'in_progress', 'unavailable'])
const FIRST: Readonly<Record<Kind, ReadonlySet<State>>> = {
  start: ATTACHMENT,
  join: ATTACHMENT,
  reattach: ATTACHMENT,
  promote: new Set(['promoted', 'unavailable']),
  choose_template: new Set(['in_progress', 'unavailable']),
  detach: new Set(['detached', 'unavailable']),
}
/** Controls an attached channel may repeat; never another subscriber's or a refusal. */
const LATER: ReadonlySet<State> = new Set([
  'template_available',
  'in_progress',
  'promoted',
])
const NEUTRAL: DraftEvent = { status: 'unavailable', reason: 'unavailable' }
const HEADERS = {
  'Content-Type': 'application/x-ndjson; charset=utf-8',
  'Cache-Control': 'private, no-store, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
  'X-Accel-Buffering': 'no',
} as const
const encoder = new TextEncoder()

type Identity = Readonly<{ kind: Kind; nonce: string; generation: number }>

/** Server-only. `run` subscribes once and returns its acknowledgement. */
export function draftChannelResponse(
  command: DraftCommand,
  run: Run,
  disconnect: () => Promise<unknown>,
  browserSignal?: AbortSignal,
): Response {
  const identity = commandIdentity(command)
  let channel: Readonly<{ lose(): void }> | undefined
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (!identity) {
        failed('invalid_command')
        const frame = encodeFrame(1, NEUTRAL)
        if (frame) controller.enqueue(frame)
        controller.close()
        return
      }
      channel = openChannel(identity, controller, run, disconnect, browserSignal)
    },
    cancel: () => channel?.lose(),
  })
  return new Response(body, { headers: HEADERS })
}

type Phase = 'awaiting' | 'open' | 'ended'
type Written = 'ok' | 'unrepresentable' | 'lost'

function openChannel(
  identity: Identity,
  controller: ReadableStreamDefaultController<Uint8Array>,
  run: Run,
  disconnect: () => Promise<unknown>,
  browserSignal?: AbortSignal,
): Readonly<{ lose(): void }> {
  const { kind, nonce, generation } = identity
  const attachment = kind === 'start' || kind === 'join' || kind === 'reattach'
  let phase: Phase = 'awaiting'
  let lost = false
  let attached = false
  let ownerClosed = false
  let earlyFailure = false
  let reported = false
  let sequence = 0
  let early: ReadonlyArray<DraftEvent> = []

  const end = () => {
    phase = 'ended'
    browserSignal?.removeEventListener('abort', lose)
    try {
      controller.close()
    } catch {
      // Already closed or cancelled by the reader.
    }
  }

  /** Exactly once, and only for a channel the owner acknowledged as attached. */
  const report = () => {
    if (!attached || ownerClosed || reported) return
    reported = true
    void Promise.resolve()
      .then(disconnect)
      .catch((error: unknown) => failed('disconnect_failed', error))
  }

  function lose(): void {
    if (lost || phase === 'ended') return
    lost = true
    if (phase === 'open') report()
    end()
  }

  function write(event: DraftEvent): Written {
    if (lost || phase === 'ended') return 'lost'
    const frame = encodeFrame(sequence + 1, event)
    if (!frame) return 'unrepresentable'
    try {
      controller.enqueue(frame)
    } catch {
      lose()
      return 'lost'
    }
    sequence += 1
    return 'ok'
  }

  function failClosed(code: string): void {
    if (phase !== 'open') return
    failed(code)
    write(NEUTRAL)
    end()
    report()
  }

  function send(event: DraftEvent | null, code: string): void {
    if (phase === 'awaiting') {
      // Held only until the first frame; bounded, and never a terminal.
      if (!event || early.length >= DRAFT_CHANNEL_MAX_FRAMES) earlyFailure = true
      else early = [...early, event]
      return
    }
    if (phase !== 'open') return
    if (!event) return failClosed(code)
    // Leave room for the neutral end the limit itself produces.
    if (sequence + 1 >= DRAFT_CHANNEL_MAX_FRAMES) return failClosed('frame_limit')
    if (write(event) === 'unrepresentable') failClosed(code)
  }

  const sink: DraftChannelSink = {
    progress(value) {
      if (!attachment || lost || phase === 'ended') return
      send(
        guard(() => progressEvent(value)),
        'malformed_progress',
      )
    },
    control(value) {
      if (!attachment || lost || phase === 'ended') return
      send(
        guard(() => controlEvent(value, identity, LATER)),
        'malformed_control',
      )
    },
    terminal(value) {
      if (!attachment || lost || phase !== 'open') {
        if (phase === 'awaiting') earlyFailure = true
        return false
      }
      const event = guard(() => terminalEvent(value))
      const written = event ? write(event) : 'unrepresentable'
      if (written === 'unrepresentable') {
        failClosed('malformed_terminal')
        return false
      }
      if (written === 'lost') return false
      end()
      return undefined
    },
    close() {
      ownerClosed = true
      if (phase === 'open') end()
    },
  }

  function acknowledged(value: unknown): void {
    const event = guard(() => controlEvent(value, identity, FIRST[kind]))
    attached = attachment && event?.status === 'control' && event.state === 'attached'
    if (lost) {
      report()
      phase = 'ended'
      return
    }
    const refused: DraftEvent = {
      status: 'control',
      nonce,
      generation,
      state: 'unavailable',
    }
    if (!event || (attached && (earlyFailure || ownerClosed))) {
      if (!event || earlyFailure) failed(event ? 'early_event' : 'malformed_ack')
      if (write(refused) === 'unrepresentable') write(NEUTRAL)
      end()
      report()
      return
    }
    if (write(event) === 'unrepresentable') write(NEUTRAL)
    if (!attached) return end()
    phase = 'open'
    const queued = early
    early = []
    for (const next of queued) send(next, 'malformed_event')
  }

  if (browserSignal?.aborted) lose()
  else browserSignal?.addEventListener('abort', lose, { once: true })
  void Promise.resolve()
    .then(() => run(sink))
    .then(acknowledged, (error: unknown) => {
      failed('run_failed', error)
      acknowledged(null)
    })
  return { lose }
}

function commandIdentity(command: unknown): Identity | null {
  const parsed = guard(() => draftCommandSchema.safeParse(command))
  if (!parsed?.success) return null
  const { kind, nonce, generation } = parsed.data
  return { kind, nonce, generation }
}

function progressEvent(value: unknown): DraftEvent | null {
  const parsed = draftEventSchema.safeParse(value)
  return parsed.success && parsed.data.status === 'progress' ? parsed.data : null
}

function terminalEvent(value: unknown): DraftEvent | null {
  const parsed = draftTerminalSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** A fresh control for this exact subscriber and generation, or nothing. */
function controlEvent(
  value: unknown,
  identity: Identity,
  allowed: ReadonlySet<State>,
): DraftEvent | null {
  const parsed = ackSchema.safeParse(value)
  if (!parsed.success) return null
  const { nonce, generation, state } = parsed.data
  if (nonce !== identity.nonce || generation !== identity.generation) return null
  if (!allowed.has(state)) return null
  const event = draftEventSchema.safeParse({
    status: 'control',
    nonce,
    generation,
    state,
  })
  return event.success ? event.data : null
}

function encodeFrame(sequence: number, event: DraftEvent): Uint8Array | null {
  return guard(() => {
    const frame = draftStreamFrameSchema.safeParse({ v: 3, sequence, event })
    if (!frame.success) return null
    const bytes = encoder.encode(`${JSON.stringify(frame.data)}\n`)
    return bytes.byteLength <= MAX_FRAME_BYTES ? bytes : null
  })
}

/** Hostile values (throwing getters, proxies) fail closed instead of throwing. */
function guard<T>(read: () => T | null): T | null {
  try {
    return read()
  } catch {
    return null
  }
}

/** Content-free: a fixed code and, at most, the error class name. */
function failed(code: string, error?: unknown): void {
  getLogger().warn(
    {
      event: code,
      contract: 'reply-draft-v3',
      ...(error === undefined
        ? {}
        : { errorName: error instanceof Error ? error.name : 'UnknownError' }),
    },
    'Draft channel failed closed',
  )
}
