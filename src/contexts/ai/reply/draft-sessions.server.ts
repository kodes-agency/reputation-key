import type { Database } from '#/shared/db'
import type { AuthContext } from '#/shared/domain/auth-context'
import { digestOf } from '#/shared/ai-operation/ai-digest'
import { REPLY_DRAFTING_V3 } from '#/shared/domain/reply-drafting-v3'
import {
  draftCommandSchema,
  draftResultSchema,
  type DraftCommand,
  type DraftSession,
  type DraftTerminal,
  type DraftProgress,
  type DraftResult,
} from '#/shared/reply/draft-session'
import {
  createDraftStageOwners,
  type DraftStageClock,
  type DraftStageAck,
  type DraftStageOutcome,
  type DraftStageSink,
} from './draft-stage-owner.server'
import {
  draftEnded,
  produceDraft,
  type DraftProducerDependencies,
} from './draft-producer.server'
import { beginDraftSession } from './draft-session-read.server'

type Sink = DraftStageSink<DraftTerminal, DraftProgress>
type Dependencies = DraftProducerDependencies &
  Readonly<{
    db: Database
    clock?: DraftStageClock
    onOutcome?: (outcome: DraftStageOutcome) => void
  }>

function identify(command: DraftCommand, actor: AuthContext) {
  const { nonce, generation, kind: _kind, ...fields } = command
  const session: DraftSession =
    'position' in fields ? (({ position: _unused, ...rest }) => rest)(fields) : fields
  const key = digestOf('repkey-reply-action-v3\0', [
    actor.organizationId,
    actor.userId,
    command.requestKey,
  ])
  const scope = digestOf('repkey-reply-subscriber-v3\0', [key, session])
  return {
    session,
    key,
    scope,
    nonce,
    generation,
    subscriber: [scope, nonce, generation].join('.'),
  }
}
function refused({ nonce, generation }: DraftCommand): DraftStageAck {
  return { nonce, generation, state: 'unavailable' }
}
const unavailable = () => draftEnded('unavailable')
const ack = (reply: DraftStageAck) =>
  draftResultSchema.parse({ status: 'control', ...reply })
const noSink: Sink = {
  progress: () => {},
  control: () => {},
  terminal: () => false,
  close: () => {},
}

/** One bounded owner map per web process. Reattachment is an operation on
 * that map. The immutable request id never looks up generated text. */
export function createDraftSessionService(deps: Dependencies) {
  const clock: DraftStageClock = deps.clock ?? {
    now: deps.now,
    schedule: (ms, fn) => {
      const timeout = setTimeout(fn, ms)
      timeout.unref?.()
      return () => clearTimeout(timeout)
    },
  }
  const owners = createDraftStageOwners<DraftTerminal, DraftProgress>({
    clock,
    end: draftEnded,
    delivery: (value) =>
      value.status === 'writer_preview'
        ? 'writer'
        : value.status === 'local_preview'
          ? 'local'
          : null,
    progress: {
      awaitingClick: { status: 'progress', step: 'waiting' },
      templateChoice: { status: 'progress', step: 'template_choice' },
    },
  })
  async function dispatch(command: DraftCommand, actor: AuthContext, sink: Sink) {
    const started = clock.now()
    const parsed = draftCommandSchema.safeParse(command)
    if (!parsed.success || !deps.credentials) return refused(command)
    const input = parsed.data
    const { key, scope, session, nonce, generation } = identify(input, actor)
    try {
      switch (input.kind) {
        case 'start': {
          if (owners.isActive(key))
            return await owners.command(key, scope, {
              kind: 'join',
              nonce,
              sink,
              explicit: session.preparation === 'explicit',
            })
          const live = await beginDraftSession(deps, session, actor)
          if (!live || (!deps.writer && live.facts.route === 'written'))
            return refused(command)
          const deadlineEpochMillis = Math.min(
            started + REPLY_DRAFTING_V3.requestMillis,
            live.expiresAt,
          )
          return await owners.start({
            key,
            scope,
            sink,
            nonce,
            deadlineEpochMillis,
            lane: session.preparation === 'automatic' ? 'background' : 'interactive',
            revalidate: live.revalidate,
            produce: (control) => produceDraft(deps, live, control, started),
            onOutcome: deps.onOutcome,
          })
        }
        case 'join':
          return await owners.command(key, scope, {
            kind: 'join',
            nonce,
            sink,
            explicit: true,
          })
        case 'reattach':
          return await owners.command(key, scope, {
            kind: 'reattach',
            nonce,
            generation,
            sink,
          })
        case 'choose_template':
          return await owners.command(key, scope, {
            kind: 'choose_template',
            nonce,
            generation,
            position: input.position,
          })
        case 'promote':
        case 'detach':
          return await owners.command(key, scope, { kind: input.kind, nonce, generation })
      }
    } catch {
      return refused(input)
    }
  }

  async function disconnect(command: DraftCommand, actor: AuthContext) {
    const { scope, key, nonce, generation } = identify(command, actor)
    return await owners.command(key, scope, { kind: 'disconnect', nonce, generation })
  }

  // An ordinary request can return one intermediate offer. Keep only a
  // live continuation for that subscriber, never the eventual result.
  type Resume = (receive: (result: DraftResult) => boolean) => void
  const choices = new Map<string, Resume>()
  async function ordinary(
    command: DraftCommand,
    actor: AuthContext,
    signal?: AbortSignal,
  ): Promise<DraftResult> {
    const parsed = draftCommandSchema.safeParse(command)
    if (!parsed.success || signal?.aborted) return unavailable()
    const input = parsed.data
    const { subscriber } = identify(input, actor)
    const resume = input.kind === 'choose_template' ? choices.get(subscriber) : undefined
    if (
      input.kind === 'detach' ||
      input.kind === 'promote' ||
      (input.kind === 'choose_template' && !resume)
    )
      return ack(await dispatch(input, actor, noSink))
    return new Promise<DraftResult>((resolve) => {
      let settled = false,
        attached = false
      const abort = () => {
        if (settled) return
        settle(draftEnded('cancelled'))
        if (attached) void disconnect(input, actor)
      }
      function settle(value: DraftResult) {
        if (settled) return false
        const safe = draftResultSchema.safeParse(value)
        settled = true
        signal?.removeEventListener('abort', abort)
        resolve(safe.success ? safe.data : unavailable())
        return safe.success
      }
      signal?.addEventListener('abort', abort, { once: true })
      let receive = settle
      const continueWith: Resume = (next) => {
        receive = next
      }
      if (resume) {
        choices.delete(subscriber)
        resume(settle)
        attached = true
      }
      const sink: Sink = {
        progress: () => {},
        control: (result) => {
          if (result.state !== 'template_available' || settled) return
          choices.set(subscriber, continueWith)
          settle(ack(result))
        },
        terminal: (result) => receive(result),
        close: () => {
          if (choices.get(subscriber) === continueWith) choices.delete(subscriber)
          receive(unavailable())
        },
      }
      void dispatch(input, actor, resume ? noSink : sink)
        .then((result) => {
          if (resume && result.state === 'in_progress') return
          if (result.state === 'attached') {
            attached = true
            if (signal?.aborted && !choices.has(subscriber)) void disconnect(input, actor)
          } else settle(result.state === 'unavailable' ? unavailable() : ack(result))
        })
        .catch(() => settle(unavailable()))
    })
  }
  return Object.freeze({ dispatch, disconnect, ordinary })
}
export type DraftSessionService = ReturnType<typeof createDraftSessionService>
