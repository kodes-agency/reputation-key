import { randomUUID } from 'node:crypto'
import { bindPreparedRequest } from '#/shared/ai-provider-control/prepared-invocation'
import {
  evidencePreparer,
  preparableV3Request,
} from '#/shared/ai-provider-control/review-evidence.test-fixtures'
import type { BindPreparedCapacity } from '#/shared/ai-provider-control/contracts'
import Redis from 'ioredis'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildAiAdmissionTrialPolicy } from './account-token-budget.server'
import {
  ANALYSIS,
  TRIAL_NOW as NOW,
  trialHarness,
  trialPolicy,
} from './ai-lane-admission-trial.test-fixtures'

const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
})
const approval = trialPolicy({ usable: 10_000_000 })
function setup(approvedWeightTokens?: number) {
  return trialHarness(
    redis,
    buildAiAdmissionTrialPolicy({
      ...approval,
      account: { ...approval.account, interactiveReserveTokens: 850_000 },
      operations: approval.operations.map((entry) =>
        entry.operationProfileVersion === ANALYSIS && approvedWeightTokens !== undefined
          ? { ...entry, approvedWeightTokens }
          : entry,
      ),
    }),
  )
}

describe('one prepared request per account hold (real Redis)', () => {
  let trial = setup()
  beforeAll(async () => {
    await redis.connect()
  })
  beforeEach(async () => {
    await trial.clear()
    trial = setup()
    await trial.warm()
  })
  afterAll(async () => {
    await trial.clear()
    await redis.quit()
  })
  const prepare = evidencePreparer()
  async function held() {
    const claim = await trial.analysis({ at: NOW })
    if (!claim.ok || !claim.bindExecution) throw new Error('expected prepared admission')
    const request = {
      ...preparableV3Request(),
      organizationId: trial.state.organization,
      propertyId: trial.state.property,
      operationId: randomUUID(),
      permitId: randomUUID(),
    }
    const bind = claim.bindExecution(request.operationId, request.permitId)
    async function run(
      override: Partial<typeof request> = {},
      interceptor: BindPreparedCapacity = bind,
      signal = new AbortController().signal,
    ) {
      const prepared = prepare.prepare({ ...request, ...override })
      try {
        return await bindPreparedRequest(prepared.invocation, signal, interceptor)
      } finally {
        prepared.invocation.canonicalProviderBytes.fill(0)
      }
    }
    return {
      id: claim.admissionId,
      bind,
      run,
      rebind: () => claim.bindExecution!(request.operationId, request.permitId),
    }
  }
  it('keeps an admitted Guest Voice request verifiable across a v2-only dispatch while stopping new staged drafts', async () => {
    const { run } = await held()
    const unlisted = trial.adapter({ policy: null })
    const other = await trial.analysis({ at: NOW + 1, admission: unlisted })
    expect(await trial.settle(unlisted, other)).toMatchObject({ ok: true })
    expect(await run()).toBe(true)
    expect(await trial.classifier({ at: NOW + 2, action: 'other' })).toMatchObject({
      ok: false,
      code: 'admission_unavailable',
    })
  })

  it('never assigns the same claim to a second gateway callback', async () => {
    const { rebind, run } = await held()
    expect(await run({}, rebind())).toBe(false)
    expect(await trial.total()).toBe(77_360)
    expect(await run()).toBe(true)
  })
  it.each(['operationId', 'permitId', 'organizationId', 'propertyId'])(
    'cannot use a real invocation from a different %s',
    async (field) => {
      const { run } = await held()
      expect(await run({ [field]: randomUUID() })).toBe(false)
      expect(await run()).toBe(false)
      expect(await trial.total()).toBe(77_360)
    },
  )
  it('refuses even a byte-for-byte copy of the proof outside its issuance', async () => {
    const { run, bind } = await held()
    expect(await run({}, (proof) => bind({ ...proof }))).toBe(false)
    expect(await trial.total()).toBe(77_360)
  })
  it('does not reprice a request cancelled during the Redis check', async () => {
    const { run } = await held()
    const controller = new AbortController()
    const pending = run({}, undefined, controller.signal)
    controller.abort()
    expect(await pending).toBe(false)
    await redis.ping()
    expect(await trial.total()).toBe(77_360)
  })
  it('blocks dispatch if cancellation races the committed adjustment', async () => {
    const { run, id } = await held()
    const controller = new AbortController()
    let adjustments = 0
    const evaluate = redis.eval.bind(redis)
    const probe = vi.spyOn(redis, 'eval').mockImplementation(async (...args) => {
      const result = await evaluate(...args)
      if (args[1] === 5 && ++adjustments === 2) controller.abort()
      return result
    })
    try {
      expect(await run({}, undefined, controller.signal)).toBe(false)
      expect(controller.signal.aborted).toBe(true)
      expect(await trial.total()).toBe(21_577)
      // A caller which cannot prove whether dispatch happened keeps the
      // measured weight for the full uncertainty window.
      await trial.adapter().release({ admissionId: id })
      expect(await trial.total()).toBe(21_577)
      expect(await redis.zscore(trial.keys.holds, id)).toBe(String(NOW + 90_000))
    } finally {
      probe.mockRestore()
    }
  })

  it('charges the ceiling first and keeps every fixed input and output token after binding', async () => {
    const { id, run } = await held()
    expect(await trial.total()).toBe(77_360)
    const outcomes = await Promise.all([run(), run()])
    expect(outcomes).toEqual([true, false])
    expect(await trial.total()).toBe(15_920 + 4096 + 1561)
    await trial.adapter().release({ admissionId: id })
    expect(await redis.zscore(trial.keys.holds, id)).toBe(String(NOW + 90_000))
    expect(await trial.total()).toBe(21_577)
  })
  it.each([45_000, 88_000])('preserves the approved floor of %i', async (floor) => {
    await trial.clear()
    trial = setup(floor)
    await trial.warm()
    const { run } = await held()
    expect(await run()).toBe(true)
    expect(await trial.total()).toBe(floor)
  })
  it.each([
    'release',
    'late',
    'lost total',
    'policy reset',
    'lost holds',
    'wrong weight',
  ])('cannot bind after %s', async (fault) => {
    const { id, run } = await held()
    if (fault === 'release') await trial.adapter().release({ admissionId: id })
    if (fault === 'late') await redis.zadd(trial.keys.holds, NOW + 59_999, id)
    if (fault === 'lost total') await redis.del(trial.keys.total)
    if (fault === 'policy reset') await redis.del(trial.keys.epoch)
    if (fault === 'lost holds') await redis.del(trial.keys.holds)
    if (fault === 'wrong weight') await redis.hincrby(trial.keys.weights, id, -1)
    const before = await trial.snapshot()
    expect(await run()).toBe(false)
    expect(await trial.snapshot()).toEqual(before)
  })
  it('settles once across replicas even when a later release reports no send', async () => {
    const { id, run } = await held()
    expect(await run()).toBe(true)
    await trial
      .adapter()
      .release({ admissionId: id, dispatch: { sentAtEpochMillis: NOW + 5500 } })
    await trial.adapter().release({ admissionId: id, dispatch: 'not_sent' })
    expect(await redis.zscore(trial.keys.holds, id)).toBe(String(NOW + 65_500))
    expect(await trial.total()).toBe(21_577)
  })
})
