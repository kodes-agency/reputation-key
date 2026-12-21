import { describe, expect, it } from 'vitest'
import {
  type Result,
  type Control,
  T0,
  A,
  B,
  flush,
  recorder,
  harness,
  stagedProducer,
} from './draft-stage-owner.test-fixtures'

describe('draft stage owner — promotion and admission', () => {
  it('waits up to four seconds for a click after a background denial, holding nothing', async () => {
    const script = stagedProducer()
    const h = harness(script.produce)
    await h.start()
    await flush()
    script.admit(0, null)
    await flush()
    expect(h.first.events).toContainEqual(['progress', 'awaiting_click'])
    await h.advance(3_999)
    expect(h.outcomes).toEqual([])
    await h.advance(1)
    expect(script.stops).toEqual(['deferred'])
    expect(h.first.terminals()).toEqual([
      ['terminal', { kind: 'end', reason: 'deferred' }],
    ])
    expect(h.outcomes[0]).toMatchObject({
      endState: 'unavailable',
      endReason: 'deferred',
    })
  })

  it('hands off to the interactive lane exactly once on a click', async () => {
    const script = stagedProducer()
    const h = harness(script.produce)
    await h.start()
    await flush()
    script.admit(0, null)
    await flush()
    const ack = await h.owners.command('request-key', 'scope', {
      kind: 'promote',
      nonce: A,
      generation: 1,
    })
    expect(ack.state).toBe('promoted')
    await flush()
    expect(script.acquired).toEqual(['background', 'interactive'])
    // Denial after the handoff ends the request; there is no second handoff.
    script.admit(1, null)
    await flush()
    expect(script.stops).toEqual(['unavailable'])
    expect(script.acquired).toHaveLength(2)
    expect(h.outcomes[0]).toMatchObject({ handoff: true, joined: true })
  })

  it('promotes only the next unclaimed stage and never a dispatched one', async () => {
    const script = stagedProducer()
    const h = harness(script.produce)
    await h.start()
    await flush()
    script.admit(0, 'lane-1')
    await flush()
    // Classifier is in flight in the background lane; the click affects the writer.
    for (let i = 0; i < 2; i++)
      expect(
        (
          await h.owners.command('request-key', 'scope', {
            kind: 'promote',
            nonce: A,
            generation: 1,
          })
        ).state,
      ).toBe('promoted')
    script.send(0)
    await flush()
    expect(script.acquired).toEqual(['background', 'interactive'])
  })

  it('joins a background admission that wins over an arriving explicit join', async () => {
    const script = stagedProducer()
    const h = harness(script.produce)
    await h.start()
    await flush()
    const second = recorder()
    await h.owners.command('request-key', 'scope', {
      kind: 'join',
      nonce: B,
      explicit: true,
      sink: second.sink,
    })
    script.admit(0, 'lane-1')
    await flush()
    // The background claim stands; the explicit claim applies to the next stage.
    expect(script.acquired).toEqual(['background'])
    script.send(0)
    await flush()
    expect(script.acquired).toEqual(['background', 'interactive'])
  })

  it('rechecks at commit and releases a claim when the subscriber left during admission', async () => {
    const script = stagedProducer()
    const h = harness(script.produce, { lane: 'interactive' })
    await h.start()
    await flush()
    await h.owners.command('request-key', 'scope', {
      kind: 'detach',
      nonce: A,
      generation: 1,
    })
    script.admit(0, 'lane-1')
    await flush()
    expect(script.released).toEqual(['lane-1'])
    expect(script.stops).toEqual(['cancelled'])
  })

  it('rechecks access at commit and stops stale work', async () => {
    let current = true
    const script = stagedProducer()
    const h = harness(script.produce, { revalidate: async () => current })
    await h.start()
    await flush()
    current = false
    script.admit(0, 'lane-1')
    await flush()
    expect(script.released).toEqual(['lane-1'])
    expect(script.stops).toEqual(['stale'])
  })

  it('aborts at the original deadline and starts nothing after it', async () => {
    const script = stagedProducer()
    const h = harness(script.produce, { deadlineEpochMillis: T0 + 10_000 })
    await h.start()
    await flush()
    script.admit(0, 'lane-1')
    await flush()
    await h.advance(10_000)
    expect(script.signal().aborted).toBe(true)
    script.send(0)
    await flush()
    expect(script.acquired).toEqual(['background'])
    expect(h.first.terminals()).toEqual([
      ['terminal', { kind: 'end', reason: 'expired' }],
    ])
    expect(h.outcomes[0]).toMatchObject({ endState: 'unavailable', endReason: 'expired' })
  })

  it('caps the click wait at the original deadline', async () => {
    const script = stagedProducer()
    const h = harness(script.produce, { deadlineEpochMillis: T0 + 2_000 })
    await h.start()
    await flush()
    script.admit(0, null)
    await flush()
    await h.advance(2_000)
    expect(h.outcomes[0]?.endReason).toBe('expired')
  })
})

describe('draft stage owner — template choice', () => {
  function templateProducer() {
    let control!: Control
    const offered: boolean[] = []
    const produce = async (owned: Control): Promise<Result> => {
      control = owned
      const chosen = await control.offerTemplate()
      offered.push(chosen)
      // An offer is made at most once per request.
      offered.push(await control.offerTemplate())
      return chosen
        ? { kind: 'local', text: 'Checked template' }
        : control.end('unavailable')
    }
    return { produce, offered }
  }

  it('accepts position zero once and closes the offer for every subscriber', async () => {
    const script = templateProducer()
    const h = harness(script.produce)
    await h.start()
    const second = recorder()
    await h.owners.command('request-key', 'scope', {
      kind: 'join',
      nonce: B,
      explicit: false,
      sink: second.sink,
    })
    await flush()
    expect(h.first.events).toEqual([
      ['control', 'template_available'],
      ['progress', 'template_choice'],
    ])
    const choose = (nonce: string, position: number) =>
      h.owners.command('request-key', 'scope', {
        kind: 'choose_template',
        nonce,
        generation: 1,
        position,
      })
    expect((await choose(A, 1)).state).toBe('unavailable')
    const [first, duplicate] = await Promise.all([choose(A, 0), choose(B, 0)])
    expect([first.state, duplicate.state]).toEqual(['in_progress', 'in_progress'])
    await flush()
    expect(script.offered).toEqual([true, false])
    expect(second.terminals()).toEqual([
      ['terminal', { kind: 'local', text: 'Checked template' }],
    ])
    expect(h.outcomes).toHaveLength(1)
    expect(h.outcomes[0]?.endState).toBe('delivered_local')
  })

  it('replays an open offer to a late joiner', async () => {
    const script = templateProducer()
    const h = harness(script.produce)
    await h.start()
    await flush()
    const late = recorder()
    await h.owners.command('request-key', 'scope', {
      kind: 'join',
      nonce: B,
      explicit: false,
      sink: late.sink,
    })
    expect(late.events).toEqual([
      ['progress', 'template_choice'],
      ['control', 'template_available'],
    ])
  })

  it('refuses a stale choice when the source changed', async () => {
    let current = true
    const script = templateProducer()
    const h = harness(script.produce, { revalidate: async () => current })
    await h.start()
    await flush()
    current = false
    const ack = await h.owners.command('request-key', 'scope', {
      kind: 'choose_template',
      nonce: A,
      generation: 1,
      position: 0,
    })
    expect(ack.state).toBe('unavailable')
    await flush()
    expect(script.offered).toEqual([false, false])
  })

  it('ends the offer at the deadline without a choice', async () => {
    const script = templateProducer()
    const h = harness(script.produce, { deadlineEpochMillis: T0 + 5_000 })
    await h.start()
    await flush()
    await h.advance(5_000)
    expect(script.offered).toEqual([false, false])
    expect(h.outcomes[0]?.endState).toBe('unavailable')
  })
})
