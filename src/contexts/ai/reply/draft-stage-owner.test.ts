import { describe, expect, it } from 'vitest'
import { type DraftStageSink } from './draft-stage-owner.server'
import {
  type Result,
  type Progress,
  type Control,
  T0,
  A,
  B,
  C,
  flush,
  deferred,
  recorder,
  harness,
  stagedProducer,
} from './draft-stage-owner.test-fixtures'

describe('draft stage owner — delivery', () => {
  it('delivers one terminal result to every live subscriber and records one joined outcome', async () => {
    const script = stagedProducer()
    const h = harness(script.produce)
    expect((await h.start()).state).toBe('attached')
    await flush()
    script.admit(0, 'lane-1')
    await flush()
    const second = recorder()
    expect(
      (
        await h.owners.command('request-key', 'scope', {
          kind: 'join',
          nonce: B,
          explicit: false,
          sink: second.sink,
        })
      ).state,
    ).toBe('attached')
    // A late joiner sees the current stage, never a history of text.
    expect(second.events).toEqual([['progress', 'reading']])
    script.send(0)
    await flush()
    script.admit(1, 'lane-2')
    await flush()
    script.send(1)
    await flush()
    expect(h.first.terminals()).toEqual([
      ['terminal', { kind: 'writer', text: 'Thank you' }],
    ])
    expect(second.terminals()).toHaveLength(1)
    expect(h.outcomes).toEqual([
      expect.objectContaining({
        endState: 'delivered_writer',
        endReason: null,
        joined: true,
        handoff: false,
      }),
    ])
    expect(h.owners.isActive('request-key')).toBe(false)
  })

  it('suppresses progress after the terminal result', async () => {
    let control!: Control
    const h = harness(async (owned) => {
      control = owned
      return { kind: 'local', text: 'Thanks' }
    })
    await h.start()
    await flush()
    control.progress('writing')
    expect(h.first.events).toEqual([
      ['terminal', { kind: 'local', text: 'Thanks' }],
      ['close'],
    ])
    expect(h.outcomes[0]?.endState).toBe('delivered_local')
  })

  it('revalidates before delivery and ends stale work without its body', async () => {
    let current = true
    const gate = deferred<Result>()
    const h = harness(() => gate.promise, { revalidate: async () => current })
    await h.start()
    current = false
    gate.resolve({ kind: 'writer', text: 'Old input' })
    await flush()
    expect(h.first.terminals()).toEqual([['terminal', { kind: 'end', reason: 'stale' }]])
    expect(h.outcomes[0]).toMatchObject({ endState: 'unavailable', endReason: 'stale' })
  })

  it('ends a producer failure as unavailable', async () => {
    const h = harness(async () => {
      throw new Error('boom')
    })
    await h.start()
    await flush()
    expect(h.first.terminals()).toEqual([
      ['terminal', { kind: 'end', reason: 'unavailable' }],
    ])
    expect(h.outcomes[0]?.endState).toBe('unavailable')
  })

  it('does not count delivery when the only channel already closed', async () => {
    const h = harness(async () => ({ kind: 'writer', text: 'Hi' }))
    const broken: DraftStageSink<Result, Progress> = {
      progress: () => {
        throw new Error('gone')
      },
      control: () => {
        throw new Error('gone')
      },
      terminal: () => {
        throw new Error('gone')
      },
      close: () => {
        throw new Error('gone')
      },
    }
    await h.start(broken)
    await flush()
    expect(h.outcomes[0]?.endState).toBe('unavailable')
  })

  it('allows one live subscriber to receive a draft when the other reports a disconnect during delivery', async () => {
    const result = deferred<Result>()
    const h = harness(() => result.promise)
    await h.start({ ...h.first.sink, terminal: () => false })
    const other = recorder()
    await h.owners.command('request-key', 'scope', {
      kind: 'join',
      nonce: B,
      explicit: false,
      sink: other.sink,
    })
    result.resolve({ kind: 'local', text: 'Hi' })
    await flush()
    expect(other.terminals()).toHaveLength(1)
    expect(h.outcomes[0]?.endState).toBe('delivered_local')
  })

  it('cannot cross the deadline while revalidating the final result', async () => {
    const permission = deferred<boolean>()
    const h = harness(async () => ({ kind: 'writer', text: 'Expired' }), {
      revalidate: () => permission.promise,
    })
    await h.start()
    await flush()
    await h.advance(71000)
    permission.resolve(true)
    await flush()
    expect(h.first.terminals()).toEqual([
      ['terminal', { kind: 'end', reason: 'expired' }],
    ])
    expect(h.outcomes[0]?.endState).toBe('unavailable')
  })

  it('does not dispatch under a disconnected subscriber or promote after losing access', async () => {
    const result = deferred<Result>()
    let allowed = true,
      control!: Control
    const h = harness(
      async (c) => {
        control = c
        return result.promise
      },
      { revalidate: async () => allowed },
    )
    await h.start()
    await flush()
    allowed = false
    const command = { nonce: A, generation: 1 }
    expect(
      (await h.owners.command('request-key', 'scope', { ...command, kind: 'promote' }))
        .state,
    ).toBe('unavailable')
    await h.owners.command('request-key', 'scope', { ...command, kind: 'disconnect' })
    expect(control.dispatch()).toBe(false)
    result.resolve({ kind: 'end', reason: 'unavailable' })
    await flush()
  })
})

describe('draft stage owner — identity and bounds', () => {
  it('refuses a different scope for the same key and an unknown key', async () => {
    const gate = deferred<Result>()
    const h = harness(() => gate.promise)
    await h.start()
    const other = recorder()
    expect((await h.start(other.sink, B, { scope: 'other-manager' })).state).toBe(
      'unavailable',
    )
    expect(
      (
        await h.owners.command('request-key', 'other-property', {
          kind: 'promote',
          nonce: A,
          generation: 1,
        })
      ).state,
    ).toBe('unavailable')
    expect(
      (
        await h.owners.command('missing', 'scope', {
          kind: 'promote',
          nonce: A,
          generation: 1,
        })
      ).state,
    ).toBe('unavailable')
    gate.resolve({ kind: 'writer', text: 'x' })
    await flush()
    expect(other.events).toEqual([])
  })

  it('joins a matching start without running a second producer', async () => {
    let runs = 0
    const gate = deferred<Result>()
    const h = harness(() => {
      runs += 1
      return gate.promise
    })
    await h.start()
    const second = recorder()
    expect((await h.start(second.sink, B)).state).toBe('attached')
    gate.resolve({ kind: 'writer', text: 'x' })
    await flush()
    expect(runs).toBe(1)
    expect(second.terminals()).toHaveLength(1)
    expect(h.outcomes).toHaveLength(1)
  })

  it('treats a repeated join from an attached subscriber as a no-op', async () => {
    const gate = deferred<Result>()
    const h = harness(() => gate.promise)
    await h.start()
    const replacement = recorder()
    const ack = await h.owners.command('request-key', 'scope', {
      kind: 'join',
      nonce: A,
      explicit: false,
      sink: replacement.sink,
    })
    expect(ack.state).toBe('in_progress')
    gate.resolve({ kind: 'writer', text: 'x' })
    await flush()
    expect(h.first.terminals()).toHaveLength(1)
    expect(replacement.events).toEqual([])
  })

  it('refuses a join whose access no longer revalidates', async () => {
    let current = true
    const gate = deferred<Result>()
    const h = harness(() => gate.promise, { revalidate: async () => current })
    await h.start()
    current = false
    const second = recorder()
    const ack = await h.owners.command('request-key', 'scope', {
      kind: 'join',
      nonce: B,
      explicit: false,
      sink: second.sink,
    })
    expect(ack.state).toBe('unavailable')
  })

  it('bounds owners, subscribers and malformed input', async () => {
    const h = harness(() => new Promise<Result>(() => undefined), {
      owners: 1,
      subscribers: 2,
    })
    expect((await h.start(recorder().sink, 'short')).state).toBe('unavailable')
    expect(
      (await h.start(recorder().sink, A, { deadlineEpochMillis: T0 - 1 })).state,
    ).toBe('unavailable')
    expect((await h.start()).state).toBe('attached')
    expect((await h.start(recorder().sink, B, { key: 'second-key' })).state).toBe(
      'unavailable',
    )
    expect((await h.start(recorder().sink, B)).state).toBe('attached')
    expect((await h.start(recorder().sink, C)).state).toBe('unavailable')
    expect(
      (
        await h.owners.command('request-key', 'scope', {
          kind: 'promote',
          nonce: A,
          generation: 0,
        })
      ).state,
    ).toBe('unavailable')
  })
})

describe('draft stage owner — generations and detachment', () => {
  it('retires the previous channel on reattach and ignores the stale generation', async () => {
    const gate = deferred<Result>()
    const h = harness(() => gate.promise)
    await h.start()
    const next = recorder()
    expect(
      (
        await h.owners.command('request-key', 'scope', {
          kind: 'reattach',
          nonce: A,
          generation: 2,
          sink: next.sink,
        })
      ).state,
    ).toBe('attached')
    expect(h.first.events).toEqual([['close']])
    // A stale detach from generation one cannot close generation two.
    expect(
      (
        await h.owners.command('request-key', 'scope', {
          kind: 'detach',
          nonce: A,
          generation: 1,
        })
      ).state,
    ).toBe('unavailable')
    // Skipping a generation is refused; a duplicate is a no-op.
    expect(
      (
        await h.owners.command('request-key', 'scope', {
          kind: 'reattach',
          nonce: A,
          generation: 4,
          sink: recorder().sink,
        })
      ).state,
    ).toBe('unavailable')
    expect(
      (
        await h.owners.command('request-key', 'scope', {
          kind: 'reattach',
          nonce: A,
          generation: 2,
          sink: recorder().sink,
        })
      ).state,
    ).toBe('in_progress')
    gate.resolve({ kind: 'writer', text: 'x' })
    await flush()
    expect(h.first.terminals()).toEqual([])
    expect(next.terminals()).toHaveLength(1)
  })

  it('keeps a disconnected subscriber for four seconds and never buffers the result', async () => {
    const gate = deferred<Result>()
    const h = harness(() => gate.promise)
    await h.start()
    await h.owners.command('request-key', 'scope', {
      kind: 'disconnect',
      nonce: A,
      generation: 1,
    })
    gate.resolve({ kind: 'writer', text: 'x' })
    await flush()
    expect(h.first.terminals()).toEqual([])
    expect(h.outcomes[0]?.endState).toBe('unavailable')
    expect(
      (
        await h.owners.command('request-key', 'scope', {
          kind: 'reattach',
          nonce: A,
          generation: 2,
          sink: recorder().sink,
        })
      ).state,
    ).toBe('unavailable')
  })

  it('lets a reattach inside the window receive the result', async () => {
    const gate = deferred<Result>()
    const h = harness(() => gate.promise)
    await h.start()
    await h.owners.command('request-key', 'scope', {
      kind: 'disconnect',
      nonce: A,
      generation: 1,
    })
    await h.advance(3_999)
    const back = recorder()
    expect(
      (
        await h.owners.command('request-key', 'scope', {
          kind: 'reattach',
          nonce: A,
          generation: 2,
          sink: back.sink,
        })
      ).state,
    ).toBe('attached')
    gate.resolve({ kind: 'writer', text: 'x' })
    await flush()
    expect(back.terminals()).toHaveLength(1)
  })

  it('cancels unsent work once the reattach window closes with nobody left', async () => {
    const script = stagedProducer()
    const h = harness(script.produce)
    await h.start()
    await flush()
    await h.owners.command('request-key', 'scope', {
      kind: 'disconnect',
      nonce: A,
      generation: 1,
    })
    await h.advance(4_000)
    expect(script.signal().aborted).toBe(true)
    script.admit(0, 'lane-1')
    await flush()
    expect(script.released).toEqual(['lane-1'])
    expect(h.outcomes[0]).toMatchObject({
      endState: 'unavailable',
      endReason: 'unavailable',
    })
  })

  it('waits for a reattach before admitting the next stage', async () => {
    const script = stagedProducer()
    const h = harness(script.produce)
    await h.start()
    await flush()
    script.admit(0, 'lane-1')
    await flush()
    await h.owners.command('request-key', 'scope', {
      kind: 'disconnect',
      nonce: A,
      generation: 1,
    })
    script.send(0)
    await flush()
    expect(script.acquired).toEqual(['background'])
    const back = recorder()
    await h.owners.command('request-key', 'scope', {
      kind: 'reattach',
      nonce: A,
      generation: 2,
      sink: back.sink,
    })
    await flush()
    expect(script.acquired).toEqual(['background', 'background'])
  })

  it('cancels unsent stages after the only subscriber detaches', async () => {
    const script = stagedProducer()
    const h = harness(script.produce)
    await h.start()
    await flush()
    expect(
      (
        await h.owners.command('request-key', 'scope', {
          kind: 'detach',
          nonce: A,
          generation: 1,
        })
      ).state,
    ).toBe('detached')
    // Duplicate detach is idempotent.
    expect(
      (
        await h.owners.command('request-key', 'scope', {
          kind: 'detach',
          nonce: A,
          generation: 1,
        })
      ).state,
    ).toBe('detached')
    expect(script.signal().aborted).toBe(true)
    script.admit(0, 'lane-1')
    await flush()
    expect(script.released).toEqual(['lane-1'])
    expect(h.first.terminals()).toEqual([])
    expect(h.outcomes[0]).toMatchObject({ endState: 'cancelled', endReason: 'cancelled' })
  })

  it('lets dispatched work settle after cancellation and starts no further stage', async () => {
    const script = stagedProducer()
    const h = harness(script.produce)
    await h.start()
    await flush()
    script.admit(0, 'lane-1')
    await flush()
    await h.owners.command('request-key', 'scope', {
      kind: 'detach',
      nonce: A,
      generation: 1,
    })
    expect(script.signal().aborted).toBe(false)
    script.send(0)
    await flush()
    expect(script.signal().aborted).toBe(true)
    expect(script.acquired).toEqual(['background'])
    expect(h.first.terminals()).toEqual([])
    expect(h.outcomes).toHaveLength(1)
    expect(h.outcomes[0]?.endState).toBe('cancelled')
  })

  it('does not let one subscriber cancel another subscriber’s delivery', async () => {
    const gate = deferred<Result>()
    const h = harness(() => gate.promise)
    await h.start()
    const second = recorder()
    await h.owners.command('request-key', 'scope', {
      kind: 'join',
      nonce: B,
      explicit: false,
      sink: second.sink,
    })
    await h.owners.command('request-key', 'scope', {
      kind: 'detach',
      nonce: A,
      generation: 1,
    })
    gate.resolve({ kind: 'writer', text: 'x' })
    await flush()
    expect(h.first.terminals()).toEqual([])
    expect(second.terminals()).toHaveLength(1)
    expect(h.outcomes[0]?.endState).toBe('delivered_writer')
  })
})
