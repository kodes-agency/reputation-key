/** Shared fakes for the draft stage owner tests: a manual clock and scripted producers. */
import {
  createDraftStageOwners,
  type DraftStageClock,
  type DraftStageControl,
  type DraftStageEndReason,
  type DraftStageLane,
  type DraftStageOutcome,
  type DraftStageSink,
  type DraftStageStart,
} from './draft-stage-owner.server'

export type Result =
  | Readonly<{ kind: 'writer' | 'local'; text: string }>
  | Readonly<{ kind: 'end'; reason: DraftStageEndReason }>
export type Progress = 'reading' | 'writing' | 'awaiting_click' | 'template_choice'
export type Control = DraftStageControl<Result, Progress>

export const T0 = 1_000_000
const DEADLINE = T0 + 60_000
export const A = 'subscriber-aaaaaaaa'
export const B = 'subscriber-bbbbbbbb'
export const C = 'subscriber-cccccccc'

export function fakeClock() {
  let now = T0
  let id = 0
  const timers = new Map<number, Readonly<{ at: number; fn: () => void }>>()
  const clock: DraftStageClock = {
    now: () => now,
    schedule(ms, fn) {
      const key = ++id
      timers.set(key, { at: now + Math.max(0, ms), fn })
      return () => timers.delete(key)
    },
  }
  async function advance(ms: number) {
    const target = now + ms
    for (;;) {
      await flush()
      const next = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort(([, x], [, y]) => x.at - y.at)[0]
      if (!next) break
      timers.delete(next[0])
      now = next[1].at
      next[1].fn()
    }
    now = target
    await flush()
  }
  return { clock, advance }
}

export async function flush() {
  for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve))
}

export function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

export function recorder() {
  const events: unknown[] = []
  const sink: DraftStageSink<Result, Progress> = {
    progress: (event) => events.push(['progress', event]),
    control: (ack) => events.push(['control', ack.state]),
    terminal: (result) => events.push(['terminal', result]),
    close: () => events.push(['close']),
  }
  const terminals = () => events.filter((event) => (event as unknown[])[0] === 'terminal')
  return { events, sink, terminals }
}

export function harness(
  produce: (control: Control) => Promise<Result>,
  options: Partial<
    Pick<DraftStageStart<Result, Progress>, 'lane' | 'deadlineEpochMillis'>
  > & { revalidate?: () => Promise<boolean>; owners?: number; subscribers?: number } = {},
) {
  const { clock, advance } = fakeClock()
  const outcomes: DraftStageOutcome[] = []
  const owners = createDraftStageOwners<Result, Progress>({
    clock,
    end: (reason) => ({ kind: 'end', reason }),
    delivery: (result) => (result.kind === 'end' ? null : result.kind),
    progress: { awaitingClick: 'awaiting_click', templateChoice: 'template_choice' },
    limits: { owners: options.owners ?? 4, subscribers: options.subscribers ?? 3 },
  })
  const first = recorder()
  const start = (
    sink = first.sink,
    nonce = A,
    overrides: Partial<DraftStageStart<Result, Progress>> = {},
  ) =>
    owners.start({
      key: 'request-key',
      scope: 'scope',
      lane: options.lane ?? 'background',
      deadlineEpochMillis: options.deadlineEpochMillis ?? DEADLINE,
      nonce,
      sink,
      revalidate: options.revalidate ?? (async () => true),
      produce,
      onOutcome: (outcome) => outcomes.push(outcome),
      ...overrides,
    })
  return { owners, first, start, advance, outcomes, clock }
}

/** A scripted two-stage producer: classify, then write, each with a real admission. */
export function stagedProducer() {
  const acquired: DraftStageLane[] = []
  const released: string[] = []
  const admissions: Array<ReturnType<typeof deferred<string | null>>> = []
  const sends: Array<ReturnType<typeof deferred<void>>> = []
  const stops: DraftStageEndReason[] = []
  let control!: Control
  const stage = async (name: string) => {
    const admitted = await control.admit<string>({
      acquire: (lane) => {
        acquired.push(lane)
        const gate = deferred<string | null>()
        admissions.push(gate)
        return gate.promise
      },
      release: async (claim) => {
        released.push(claim)
      },
    })
    if (admitted.status === 'stopped') {
      stops.push(admitted.reason)
      return false
    }
    if (!control.dispatch()) {
      released.push(admitted.claim)
      return false
    }
    const sent = deferred<void>()
    sends.push(sent)
    control.progress(name === 'classify' ? 'reading' : 'writing')
    await sent.promise
    control.settled()
    return true
  }
  const produce = async (owned: Control): Promise<Result> => {
    control = owned
    if (!(await stage('classify'))) return control.end(stops.at(-1) ?? 'unavailable')
    if (!(await stage('write'))) return control.end(stops.at(-1) ?? 'unavailable')
    return { kind: 'writer', text: 'Thank you' }
  }
  return {
    produce,
    acquired,
    released,
    stops,
    signal: () => control.signal,
    admit: (index: number, claim: string | null) => admissions[index]!.resolve(claim),
    send: (index: number) => sends[index]!.resolve(),
  }
}
