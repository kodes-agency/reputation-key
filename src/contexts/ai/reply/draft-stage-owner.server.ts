/**
 * The bounded in-process owner of one live drafting request (design D, "Request
 * ownership and accounting"). It is generic over the terminal result `R` and the
 * content-free progress `P`; the concrete producer, transports and projections
 * live elsewhere. It holds no lane, budget or provider connection itself: the
 * producer calls `admit` before each stage, `dispatch`/`settled` around a send,
 * and `offerTemplate` after a definitive writer failure. Nothing is stored, and a
 * terminal body is never buffered for a later reconnection.
 */
import {
  DEFAULT_LIMITS,
  DRAFT_STAGE_NONCE,
  MAX_KEY_LENGTH,
  validCommand,
  validText,
  type DraftStageLane,
  type DraftStageControlState,
  type DraftStageAck,
  type DraftStageEndReason,
  type DraftStageOutcome,
  type DraftStageSink,
  type DraftStageAdmission,
  type DraftStageAdmitted,
  type DraftStageControl,
  type DraftStageStart,
  type DraftStageCommand,
  type DraftStageOwnersConfig,
  type DraftStageOwners,
  type DraftStageLimits,
} from './draft-stage-contract.server'

export type {
  DraftStageClock,
  DraftStageLane,
  DraftStageControlState,
  DraftStageAck,
  DraftStageEndReason,
  DraftStageOutcome,
  DraftStageSink,
  DraftStageAdmission,
  DraftStageAdmitted,
  DraftStageControl,
  DraftStageProducer,
  DraftStageStart,
  DraftStageCommand,
  DraftStageOwnersConfig,
  DraftStageOwners,
} from './draft-stage-contract.server'

type Resolved<R, P> = Omit<DraftStageOwnersConfig<R, P>, 'limits'> & DraftStageLimits

type Owner<R, P> = Readonly<{
  run(): void
  join(
    nonce: string,
    sink: DraftStageSink<R, P>,
    explicit: boolean,
  ): Promise<DraftStageAck>
  command(command: DraftStageCommand<R, P>): Promise<DraftStageAck>
}>

export function createDraftStageOwners<R, P>(
  config: DraftStageOwnersConfig<R, P>,
): DraftStageOwners<R, P> {
  const { limits, ...rest } = config
  const resolved: Resolved<R, P> = { ...rest, ...DEFAULT_LIMITS, ...limits }
  const owners = new Map<string, Readonly<{ scope: string; owner: Owner<R, P> }>>()
  const refused = (nonce: string, generation: number): DraftStageAck => ({
    nonce,
    generation,
    state: 'unavailable',
  })

  return {
    async start(input) {
      const { key, scope, nonce, lane, deadlineEpochMillis: deadline } = input
      if (
        !validText(key, MAX_KEY_LENGTH) ||
        !validText(scope, MAX_KEY_LENGTH) ||
        !DRAFT_STAGE_NONCE.test(String(nonce)) ||
        (lane !== 'background' && lane !== 'interactive') ||
        !Number.isSafeInteger(deadline) ||
        deadline <= resolved.clock.now()
      )
        return refused(String(nonce), 1)
      const existing = owners.get(key)
      if (existing)
        return existing.scope === scope
          ? existing.owner.join(nonce, input.sink, lane === 'interactive')
          : refused(nonce, 1)
      if (owners.size >= resolved.owners) return refused(nonce, 1)
      const owner: Owner<R, P> = createOwner(resolved, input, () => {
        if (owners.get(key)?.owner === owner) owners.delete(key)
      })
      owners.set(key, { scope, owner })
      owner.run()
      return { nonce, generation: 1, state: 'attached' }
    },
    async command(key, scope, command) {
      const generation = command?.kind === 'join' ? 1 : Number(command?.generation)
      const nonce = String(command?.nonce)
      const entry = owners.get(key)
      if (!entry || entry.scope !== scope || !validCommand(command))
        return refused(nonce, generation)
      return entry.owner.command(command)
    },
    isActive: (key) => owners.has(key),
  }
}

type Subscriber<R, P> = {
  readonly nonce: string
  readonly generation: number
  readonly sink: DraftStageSink<R, P>
  connected: boolean
  cancelWindow: (() => void) | null
}

type Offer = 'none' | 'open' | 'checking' | 'chosen' | 'closed'

function safely(call: () => void): void {
  try {
    call()
  } catch {
    // A subscriber channel may already be gone; delivery never affects the work.
  }
}

function createOwner<R, P>(
  cfg: Resolved<R, P>,
  start: DraftStageStart<R, P>,
  onFinish: () => void,
): Owner<R, P> {
  const { clock } = cfg
  const deadline = start.deadlineEpochMillis
  const startedAt = clock.now()
  const controller = new AbortController()
  const subscribers = new Map<string, Subscriber<R, P>>()
  const retired = new Map<string, number>()
  const waiters = new Set<() => void>()
  let lane = start.lane
  let promotionRequested = false
  let handoff = false
  let joined = false
  let cancelledAny = false
  let inflight = 0
  let offer: Offer = 'none'
  let closing: DraftStageEndReason | null = null
  let producerReason: DraftStageEndReason | null = null
  let finished = false
  let lastProgress: Readonly<{ event: P }> | null = null
  let tail: Promise<unknown> = Promise.resolve()
  let cancelDeadline: () => void = () => undefined

  /** Attachment, generations, promotion, detachment and admission decisions run in order. */
  function serial<T>(task: () => T | Promise<T>): Promise<T> {
    const run = tail.then(task)
    tail = run.catch(() => undefined)
    return run
  }

  const notify = () => {
    for (const waiter of [...waiters]) waiter()
  }

  function waitFor(predicate: () => boolean, until: number): Promise<boolean> {
    if (predicate()) return Promise.resolve(true)
    if (clock.now() >= until) return Promise.resolve(false)
    return new Promise((resolve) => {
      const done = (value: boolean) => {
        waiters.delete(check)
        cancel()
        resolve(value)
      }
      const check = () => {
        if (predicate()) done(true)
      }
      const cancel = clock.schedule(until - clock.now(), () => done(predicate()))
      waiters.add(check)
    })
  }

  const connected = () => [...subscribers.values()].filter((entry) => entry.connected)
  const hasLive = () => connected().length > 0
  const hasInterested = () => subscribers.size > 0
  const ack = (nonce: string, generation: number, state: DraftStageControlState) => ({
    nonce,
    generation,
    state,
  })

  async function revalidate(): Promise<boolean> {
    try {
      return (await start.revalidate()) === true
    } catch {
      return false
    }
  }

  function close(reason: DraftStageEndReason): void {
    if (finished) return
    closing ??= reason
    // Already dispatched work settles and keeps its spend; expiry stops everything.
    if (inflight === 0 || reason === 'expired') controller.abort()
    notify()
  }

  function retire(entry: Subscriber<R, P>): void {
    subscribers.delete(entry.nonce)
    retired.set(entry.nonce, entry.generation)
    entry.cancelWindow?.()
    safely(() => entry.sink.close())
    if (!finished && subscribers.size === 0)
      close(cancelledAny ? 'cancelled' : 'unavailable')
    notify()
  }

  function attach(nonce: string, generation: number, sink: DraftStageSink<R, P>): void {
    subscribers.set(nonce, {
      nonce,
      generation,
      sink,
      connected: true,
      cancelWindow: null,
    })
    const progress = lastProgress
    if (progress) safely(() => sink.progress(progress.event))
    if (offer === 'open')
      safely(() => sink.control(ack(nonce, generation, 'template_available')))
    notify()
  }

  function broadcastControl(state: DraftStageControlState, except?: string): void {
    for (const entry of connected())
      if (entry.nonce !== except)
        safely(() => entry.sink.control(ack(entry.nonce, entry.generation, state)))
  }

  function progress(event: P): void {
    if (finished || controller.signal.aborted) return
    lastProgress = { event }
    for (const entry of connected()) safely(() => entry.sink.progress(event))
  }

  function requestPromotion(): void {
    joined = true
    if (lane === 'interactive') return
    promotionRequested = true
    notify()
  }

  async function stillLive(): Promise<DraftStageEndReason | null> {
    if (closing) return closing
    if (clock.now() >= deadline) return 'expired'
    if (!hasLive()) return 'unavailable'
    if (!(await revalidate())) return 'stale'
    return closing ?? (hasLive() ? null : 'unavailable')
  }

  async function awaitRecipient(): Promise<boolean> {
    await waitFor(() => closing !== null || hasLive() || !hasInterested(), deadline)
    return closing === null && hasLive()
  }

  const stopped = (reason: DraftStageEndReason) =>
    ({ status: 'stopped', reason }) as const

  async function confirmAdmission<T>(
    admission: DraftStageAdmission<T>,
    used: DraftStageLane,
    granted: T,
  ): Promise<DraftStageAdmitted<T>> {
    const recheck = await serial(stillLive)
    if (!recheck) return { status: 'admitted', lane: used, claim: granted }
    try {
      await admission.release(granted)
    } catch {
      // The producer's own recovery fences an unreleased claim.
    }
    return stopped(recheck)
  }

  async function selectLane() {
    const reason = await stillLive()
    // The single explicit handoff applies to the next unclaimed stage only.
    if (!reason && lane === 'background' && promotionRequested) {
      lane = 'interactive'
      handoff = true
    }
    return reason
  }

  async function awaitPromotion(): Promise<DraftStageEndReason | null> {
    // Background capacity was refused: writing has not started. Hold nothing.
    progress(cfg.progress.awaitingClick)
    const until = Math.min(clock.now() + cfg.clickWaitMillis, deadline)
    await waitFor(() => closing !== null || promotionRequested || !hasInterested(), until)
    if (closing !== null) return closing
    if (!promotionRequested) return hasInterested() ? 'deferred' : 'unavailable'
    return null
  }

  async function admit<T>(
    admission: DraftStageAdmission<T>,
  ): Promise<DraftStageAdmitted<T>> {
    for (;;) {
      if (!(await awaitRecipient()))
        return stopped(closing ?? (clock.now() >= deadline ? 'expired' : 'unavailable'))
      const refusal = await serial(selectLane)
      if (refusal) return stopped(refusal)
      const used = lane
      let claim: T | null
      try {
        claim = await admission.acquire(used)
      } catch {
        claim = null
      }
      if (claim !== null) return confirmAdmission(admission, used, claim)
      if (used === 'interactive') return stopped(closing ?? 'unavailable')
      const reason = await awaitPromotion()
      if (reason) return stopped(reason)
    }
  }

  function canSend() {
    return (
      !finished &&
      closing === null &&
      !controller.signal.aborted &&
      hasLive() &&
      clock.now() < deadline
    )
  }

  function dispatch(): boolean {
    if (!canSend()) return false
    inflight += 1
    return true
  }

  function settled(): void {
    if (inflight > 0) inflight -= 1
    if (inflight === 0 && closing !== null) controller.abort()
  }

  async function offerTemplate(): Promise<boolean> {
    const opened = await serial(() => {
      if (finished || closing !== null || offer !== 'none' || !hasLive()) return false
      offer = 'open'
      broadcastControl('template_available')
      progress(cfg.progress.templateChoice)
      return true
    })
    if (!opened) return false
    await waitFor(
      () => closing !== null || offer !== 'open' || !hasInterested(),
      deadline,
    )
    return serial(() => {
      if (offer === 'chosen' && closing === null) return true
      offer = 'closed'
      return false
    })
  }

  async function choose(entry: Subscriber<R, P>, position: number) {
    const reply = (state: DraftStageControlState) =>
      ack(entry.nonce, entry.generation, state)
    if (offer === 'checking' || offer === 'chosen') return reply('in_progress')
    if (offer !== 'open' || position !== 0) return reply('unavailable')
    offer = 'checking'
    const current = clock.now() < deadline && (await revalidate())
    if (!current || closing !== null || offer !== 'checking') {
      offer = 'closed'
      notify()
      return reply('unavailable')
    }
    offer = 'chosen'
    broadcastControl('in_progress', entry.nonce)
    notify()
    return reply('in_progress')
  }

  function disconnect(entry: Subscriber<R, P>) {
    if (!entry.connected) return ack(entry.nonce, entry.generation, 'detached')
    entry.connected = false
    const window = Math.max(0, Math.min(cfg.reattachMillis, deadline - clock.now()))
    entry.cancelWindow = clock.schedule(window, () => {
      void serial(() => {
        if (subscribers.get(entry.nonce) === entry && !entry.connected) retire(entry)
      })
    })
    notify()
    return ack(entry.nonce, entry.generation, 'detached')
  }

  async function join(nonce: string, sink: DraftStageSink<R, P>, explicit: boolean) {
    return serial(async () => {
      if (subscribers.has(nonce)) return ack(nonce, 1, 'in_progress')
      if (
        finished ||
        closing !== null ||
        retired.has(nonce) ||
        subscribers.size + retired.size >= cfg.subscribers ||
        clock.now() >= deadline ||
        !(await revalidate()) ||
        clock.now() >= deadline ||
        finished ||
        closing !== null
      )
        return ack(nonce, 1, 'unavailable')
      attach(nonce, 1, sink)
      joined = true
      if (explicit) requestPromotion()
      return ack(nonce, 1, 'attached')
    })
  }

  async function reattach(nonce: string, generation: number, sink: DraftStageSink<R, P>) {
    const previous = subscribers.get(nonce)
    if (previous?.generation === generation) return ack(nonce, generation, 'in_progress')
    if (
      !previous ||
      generation !== previous.generation + 1 ||
      finished ||
      closing !== null ||
      !(await revalidate()) ||
      clock.now() >= deadline ||
      subscribers.get(nonce) !== previous ||
      finished ||
      closing !== null
    )
      return ack(nonce, generation, 'unavailable')
    previous.cancelWindow?.()
    safely(() => previous.sink.close())
    attach(nonce, generation, sink)
    return ack(nonce, generation, 'attached')
  }

  function command(input: DraftStageCommand<R, P>): Promise<DraftStageAck> {
    if (input.kind === 'join') return join(input.nonce, input.sink, input.explicit)
    return serial(async () => {
      const { nonce, generation } = input
      if (input.kind === 'reattach') return reattach(nonce, generation, input.sink)
      if (input.kind === 'detach' && retired.get(nonce) === generation)
        return ack(nonce, generation, 'detached')
      const entry = subscribers.get(nonce)
      // An older generation can neither close nor receive from a later one.
      if (!entry || entry.generation !== generation || finished)
        return ack(nonce, generation, 'unavailable')
      switch (input.kind) {
        case 'detach':
          cancelledAny = true
          retire(entry)
          return ack(nonce, generation, 'detached')
        case 'disconnect':
          return disconnect(entry)
        case 'promote':
          if (!entry.connected || !canSend() || !(await revalidate()) || !canSend())
            return ack(nonce, generation, 'unavailable')
          requestPromotion()
          return ack(nonce, generation, 'promoted')
        case 'choose_template':
          if (!entry.connected || closing !== null)
            return ack(nonce, generation, 'unavailable')
          return choose(entry, input.position)
      }
    })
  }

  function outcome(delivered: R | null): DraftStageOutcome {
    const kind = delivered === null ? null : cfg.delivery(delivered)
    const endState =
      kind === 'writer'
        ? 'delivered_writer'
        : kind === 'local'
          ? 'delivered_local'
          : delivered === null && cancelledAny
            ? 'cancelled'
            : 'unavailable'
    return {
      endState,
      endReason: kind
        ? null
        : (closing ?? producerReason ?? (delivered ? null : 'unavailable')),
      joined,
      handoff,
      startedAtEpochMillis: startedAt,
      endedAtEpochMillis: clock.now(),
    }
  }

  function finish(result: R | null): Promise<void> {
    return serial(async () => {
      if (finished) return
      let payload: R = result ?? cfg.end('unavailable')
      if (result === null) producerReason ??= 'unavailable'
      if (closing !== null) payload = cfg.end(closing)
      else if (clock.now() >= deadline) {
        closing = 'expired'
        payload = cfg.end('expired')
      } else if (!(await revalidate())) {
        producerReason = 'stale'
        payload = cfg.end('stale')
      }
      // A settings read can finish after the deadline timer has fired.
      if (closing !== null || clock.now() >= deadline)
        payload = cfg.end(closing ?? 'expired')
      finished = true
      cancelDeadline()
      controller.abort()
      const recipients = connected()
      let accepted = false
      for (const entry of recipients)
        safely(() => {
          if (entry.sink.terminal(payload) !== false) accepted = true
        })
      for (const entry of subscribers.values()) {
        entry.cancelWindow?.()
        safely(() => entry.sink.close())
      }
      subscribers.clear()
      notify()
      onFinish()
      const record = outcome(accepted ? payload : null)
      safely(() => start.onOutcome?.(record))
    })
  }

  const control: DraftStageControl<R, P> = Object.freeze({
    signal: controller.signal,
    deadlineEpochMillis: deadline,
    progress,
    admit,
    canSend,
    dispatch,
    settled,
    offerTemplate,
    end: (reason: DraftStageEndReason) => {
      producerReason ??= reason
      return cfg.end(reason)
    },
  })

  return {
    run() {
      attach(start.nonce, 1, start.sink)
      cancelDeadline = clock.schedule(Math.max(0, deadline - clock.now()), () =>
        close('expired'),
      )
      void Promise.resolve()
        .then(() => start.produce(control))
        .then(
          (result) => finish(result),
          () => finish(null),
        )
    },
    join,
    command,
  }
}
