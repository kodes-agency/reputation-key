import { replyDraftingV2AdmissionStage } from '../reply/workflow.server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import Redis from 'ioredis'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { aiAdmissionTrialWarmupMillis } from '../domain/admission-lanes'
import {
  LEGACY_DRAFT,
  LEGACY_DRAFT_DEPLOYMENT,
  SCENARIO,
  DEPLOYMENT,
  TRIAL_NOW as NOW,
  actionKeyOf,
  trialHarness,
  trialPolicy,
} from './ai-lane-admission-trial.test-fixtures'

// The account-wide rolling token weight, in the real Redis admission check. In
// the 100-unit fixture a classifier weighs 12, a writer 20 and an analysis 10.

const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379'
const policy = trialPolicy()
const WARMUP = aiAdmissionTrialWarmupMillis(policy)

describe('account token budget (real Redis)', () => {
  const redis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 })
  const trial = trialHarness(redis, policy)
  const admission = trial.adapter()

  /** Hold weight with background analyses whose in-flight slots are released. */
  const holdAnalyses = async (count: number, at = NOW) => {
    for (let index = 0; index < count; index += 1) {
      const claim = await trial.settle(admission, await trial.analysis({ at, admission }))
      expect(claim.ok).toBe(true)
    }
  }

  const legacyDraft = (at: number) =>
    admission.acquire({
      organizationId: trial.state.organization,
      propertyId: propertyId(randomUUID()),
      lane: 'interactive',
      nowEpochMillis: at,
      operationProfileVersion: LEGACY_DRAFT,
      providerDeploymentProfileVersion: LEGACY_DRAFT_DEPLOYMENT,
    })

  beforeAll(async () => {
    await redis.connect()
  })

  beforeEach(async () => {
    await trial.clear()
    await trial.warm(admission)
  })

  afterAll(async () => {
    await trial.clear()
    await redis.quit()
  })

  describe('the 100-unit fixture', () => {
    it('refuses the classifier with 70 held although calls are free, changing nothing', async () => {
      await holdAnalyses(7)
      expect(await trial.total()).toBe(70)
      const before = await trial.snapshot()

      const claim = await trial.classifier({ at: NOW + 1, action: 'a', admission })

      expect(claim).toEqual({
        ok: false,
        code: 'admission_busy',
        // The first hold that frees enough room: an analysis sent by NOW + 30 s.
        retryAfterEpochMillis: NOW + 90_000,
        scope: 'global',
      })
      expect(await trial.snapshot()).toEqual(before)
    })

    it('admits it with 68 held, leaves 80 and lets one writer compete for the last 20', async () => {
      await holdAnalyses(6)
      await trial.settle(admission, await legacyDraft(NOW))
      expect(await trial.total()).toBe(68)

      const classifier = await trial.classifier({ at: NOW + 1, action: 'a', admission })
      expect(classifier.ok).toBe(true)
      expect(await trial.total()).toBe(80)
      await trial.settle(admission, classifier)

      const writer = await trial.writer({ at: NOW + 2, action: 'a', admission })
      expect(writer.ok).toBe(true)
      expect(await trial.total()).toBe(100)
      await trial.settle(admission, writer)

      const repair = await trial.writer({ at: NOW + 3, action: 'a', admission })
      expect(repair).toMatchObject({ ok: false, code: 'admission_busy', scope: 'global' })
      expect(await trial.total()).toBe(100)
    })

    it('lets an intervening guest call take the room the writer was not given', async () => {
      await holdAnalyses(6)
      await trial.settle(admission, await legacyDraft(NOW))
      await trial.settle(
        admission,
        await trial.classifier({ at: NOW + 1, action: 'a', admission }),
      )

      // Another property's writer arrives between classification and writing.
      const other = await trial.writer({
        at: NOW + 2,
        action: 'b',
        property: propertyId(randomUUID()),
        admission,
      })
      expect(other.ok).toBe(true)

      await expect(
        trial.writer({ at: NOW + 3, action: 'a', admission }),
      ).resolves.toMatchObject({
        ok: false,
        code: 'admission_busy',
        scope: 'global',
      })
    })
  })

  it('counts both lanes against one account total', async () => {
    await holdAnalyses(9)

    await expect(
      trial.writer({ at: NOW + 1, action: 'a', admission }),
    ).resolves.toMatchObject({ ok: false, scope: 'global' })
    // Eight units of legacy work fit. No sender may overdraw the last two.
    const draft = await legacyDraft(NOW + 2)
    expect(draft.ok).toBe(true)
    expect(await trial.total()).toBe(98)
    const snapshot = await trial.snapshot()
    await expect(trial.analysis({ at: NOW + 3, admission })).resolves.toMatchObject({
      ok: false,
      code: 'admission_busy',
      scope: 'global',
    })
    await expect(legacyDraft(NOW + 4)).resolves.toMatchObject({
      ok: false,
      code: 'admission_busy',
      scope: 'global',
    })
    expect(await trial.snapshot()).toEqual(snapshot)
  })

  it('shares the account total between two replicas', async () => {
    const replica = trial.adapter()
    await holdAnalyses(4)
    for (let index = 0; index < 3; index += 1) {
      await trial.settle(replica, await trial.analysis({ at: NOW, admission: replica }))
    }
    expect(await trial.total()).toBe(70)

    for (const each of [admission, replica]) {
      await expect(
        trial.classifier({ at: NOW + 1, action: 'a', admission: each }),
      ).resolves.toMatchObject({ ok: false, scope: 'global' })
    }
  })

  describe('holds each weight until a minute after its last possible dispatch', () => {
    it('frees it exactly then, and not a millisecond earlier', async () => {
      await holdAnalyses(7)

      await expect(
        trial.classifier({ at: NOW + 89_999, action: 'a', admission }),
      ).resolves.toMatchObject({ ok: false, scope: 'global' })
      const claim = await trial.classifier({ at: NOW + 90_000, action: 'a', admission })

      expect(claim.ok).toBe(true)
      expect(await trial.total()).toBe(12)
    })

    it('keeps the full bound across release when the outcome is uncertain', async () => {
      const claim = await trial.classifier({ at: NOW, action: 'a', admission })
      if (!claim.ok) throw new Error('expected admission')

      await admission.release({ admissionId: claim.admissionId })

      expect(await trial.total()).toBe(12)
      expect(await redis.zscore(trial.keys.holds, claim.admissionId)).toBe(
        String(NOW + 30_000 + 60_000),
      )
    })

    it('removes it early only on proof of no send', async () => {
      const claim = await trial.classifier({ at: NOW, action: 'a', admission })
      if (!claim.ok) throw new Error('expected admission')

      await admission.release({ admissionId: claim.admissionId, dispatch: 'not_sent' })
      // A second proof changes nothing.
      await admission.release({ admissionId: claim.admissionId, dispatch: 'not_sent' })

      expect(await trial.total()).toBe(0)
      expect(await redis.zcard(trial.keys.holds)).toBe(0)
    })

    it('shortens it to a minute after a confirmed send, never lengthens it', async () => {
      const early = await trial.classifier({ at: NOW, action: 'a', admission })
      const late = await trial.classifier({
        at: NOW,
        action: 'b',
        property: propertyId(randomUUID()),
        admission,
      })
      if (!early.ok || !late.ok) throw new Error('expected admissions')

      await admission.release({
        admissionId: early.admissionId,
        dispatch: { sentAtEpochMillis: NOW + 1_000 },
      })
      await admission.release({
        admissionId: late.admissionId,
        dispatch: { sentAtEpochMillis: NOW + 50_000 },
      })

      expect(await redis.zscore(trial.keys.holds, early.admissionId)).toBe(
        String(NOW + 61_000),
      )
      expect(await redis.zscore(trial.keys.holds, late.admissionId)).toBe(
        String(NOW + 90_000),
      )
    })
  })

  describe('never infers room it cannot verify', () => {
    it('uses the Redis clock across replicas even when their clocks disagree by an hour', async () => {
      await trial.clear()
      // Real wall clock, including the two acquire scripts and each settlement.
      const first = trial.adapter({ realClock: true })
      const fast = trial.adapter({ realClock: true })
      const [seconds, micros] = await redis.time()
      const serverNow = Number(seconds) * 1000 + Math.floor(Number(micros) / 1000)
      const ahead = serverNow + 3_600_000
      await expect(
        trial.classifier({ at: serverNow, action: 'cold', admission: first }),
      ).resolves.toMatchObject({ ok: false, code: 'admission_unavailable' })
      await expect(
        trial.classifier({ at: ahead, action: 'cold', admission: fast }),
      ).resolves.toMatchObject({ ok: false, code: 'admission_unavailable' })
      await redis.hset(trial.keys.epoch, 'since', serverNow - WARMUP - 1)
      for (let index = 0; index < 7; index++) {
        const analysis = await trial.analysis({ at: serverNow, admission: first })
        if (!analysis.ok) throw new Error('expected admission')
        await first.release({
          admissionId: analysis.admissionId,
          dispatch: { sentAtEpochMillis: serverNow - 3_600_000 },
        })
        expect(
          Number(await redis.zscore(trial.keys.holds, analysis.admissionId)),
        ).toBeGreaterThanOrEqual(serverNow + 60_000)
      }
      const denied = await trial.classifier({
        at: ahead,
        action: 'held',
        admission: fast,
      })
      if (denied.ok || denied.code !== 'admission_busy')
        throw new Error('fast clock freed capacity')
      expect(denied.retryAfterEpochMillis).toBeGreaterThan(ahead)
      expect(denied.retryAfterEpochMillis).toBeLessThanOrEqual(ahead + 60_000)
      expect(await trial.total()).toBe(70)
    })
    it('closes for different account shares with the same policy name', async () => {
      const different = trial.adapter({ policy: trialPolicy({ usable: 110 }) })
      await expect(
        trial.classifier({ at: NOW + 1, action: 'a', admission: different }),
      ).resolves.toMatchObject({ ok: false, code: 'admission_unavailable' })
      await expect(
        trial.classifier({ at: NOW + 2, action: 'b', admission }),
      ).resolves.toMatchObject({ ok: false, code: 'admission_unavailable' })
    })
    it('refuses new stage work after a reset until the warm-up has passed', async () => {
      await trial.clear()

      await expect(
        trial.classifier({ at: NOW, action: 'a', admission }),
      ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
      // Legacy work continues, counted.
      expect((await trial.analysis({ at: NOW + 1, admission })).ok).toBe(true)
      await expect(
        trial.classifier({ at: NOW + WARMUP - 1, action: 'a', admission }),
      ).resolves.toMatchObject({ ok: false, code: 'admission_unavailable' })

      const claim = await trial.classifier({ at: NOW + WARMUP, action: 'a', admission })
      expect(claim.ok).toBe(true)
    })

    it.each(['weights', 'total', 'all'] as const)(
      'refuses lost or inconsistent ledger data (%s) even with an established epoch',
      async (lost) => {
        await holdAnalyses(3)
        if (lost === 'weights') await redis.del(trial.keys.weights)
        else if (lost === 'total') await redis.set(trial.keys.total, 1)
        else await redis.del(trial.keys.weights, trial.keys.holds, trial.keys.total)
        await expect(
          trial.classifier({ at: NOW + 1, action: 'a', admission }),
        ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
        await expect(
          trial.classifier({ at: NOW + 60_001, action: 'a', admission }),
        ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
      },
    )
    it('holds a real legacy drafting lease for the entire dispatch allowance', async () => {
      const claim = await admission.acquire({
        organizationId: trial.state.organization,
        propertyId: trial.state.property,
        lane: 'interactive',
        nowEpochMillis: NOW,
        ...replyDraftingV2AdmissionStage(NOW),
      })
      if (!claim.ok) throw new Error('Registered v2 timing was rejected by the trial')
      expect(Number(await redis.zscore(trial.keys.holds, claim.admissionId))).toBe(
        NOW + 150_000,
      )
    })
    it('does not lose an old sender after the minute counter expires', async () => {
      const old = trial.adapter({ policy: null })
      const claim = await old.acquire({
        organizationId: trial.state.organization,
        propertyId: trial.state.property,
        lane: 'background',
        nowEpochMillis: NOW,
      })
      expect(claim.ok).toBe(true)
      await trial.settle(old, claim)
      await expect(
        trial.classifier({ at: NOW + 60_001, action: 'a', admission }),
      ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
    })
    it('treats a lost total as unverifiable and restarts the epoch', async () => {
      await holdAnalyses(1)
      await redis.del(trial.keys.total)

      await expect(
        trial.classifier({ at: NOW + 1, action: 'a', admission }),
      ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
      expect(await redis.zcard(trial.keys.holds)).toBe(0)
      expect(await redis.hget(trial.keys.epoch, 'since')).toBe(String(NOW + 1))
    })

    it('treats lost holds under a positive total as unverifiable', async () => {
      await holdAnalyses(1)
      await redis.del(trial.keys.holds)

      await expect(
        trial.classifier({ at: NOW + 1, action: 'a', admission }),
      ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
    })

    it('refuses while expired weights exceed one cleanup, then recovers', async () => {
      const small = trialPolicy({ cleanupLimit: 2 })
      const bounded = trialHarness(redis, small)
      const boundedAdmission = bounded.adapter()
      await bounded.warm(boundedAdmission)
      for (let index = 0; index < 4; index += 1) {
        await bounded.settle(
          boundedAdmission,
          await bounded.analysis({ at: NOW, admission: boundedAdmission }),
        )
      }

      await expect(
        bounded.classifier({
          at: NOW + 90_000,
          action: 'a',
          admission: boundedAdmission,
        }),
      ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
      const claim = await bounded.classifier({
        at: NOW + 90_001,
        action: 'a',
        admission: boundedAdmission,
      })
      expect(claim.ok).toBe(true)
      expect(await bounded.total()).toBe(12)
      await bounded.clear()
    })

    it('restarts when a replica runs another policy version', async () => {
      const other = trial.adapter({
        policy: trialPolicy({ policyVersion: 'reply-stage-trial-v2' }),
      })
      await trial.settle(other, await trial.analysis({ at: NOW, admission: other }))

      await expect(
        trial.classifier({ at: NOW + 1, action: 'a', admission }),
      ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
    })

    it('restarts when an admission in the minute was not accounted (an old replica)', async () => {
      const old = trial.adapter({ policy: null })
      await trial.settle(
        old,
        await old.acquire({
          organizationId: organizationId(`org-${randomUUID()}`),
          propertyId: propertyId(randomUUID()),
          lane: 'background',
          nowEpochMillis: NOW,
        }),
      )

      await expect(
        trial.classifier({ at: NOW + 1, action: 'a', admission }),
      ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
      // A minute later the old admission has aged out, but the warm-up restarted.
      await expect(
        trial.classifier({ at: NOW + 60_001, action: 'a', admission }),
      ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
      expect(
        (await trial.classifier({ at: NOW + 1 + WARMUP, action: 'a', admission })).ok,
      ).toBe(true)
    })
  })

  describe('takes stage facts from the server policy only', () => {
    const refused = { ok: false, code: 'admission_unavailable' }

    it.each([
      ['an unknown operation', { operationProfileVersion: 'reply-scenario-v9' }],
      [
        'another deployment',
        { providerDeploymentProfileVersion: 'private-beta-global-v3' },
      ],
      ['no latest dispatch', { latestDispatchEpochMillis: undefined }],
      ['a passed latest dispatch', { latestDispatchEpochMillis: NOW - 1 }],
      ['a dispatch beyond the allowance', { latestDispatchEpochMillis: NOW + 70_001 }],
      ['no action identity', { actionKey: undefined }],
      ['a non-hash action identity', { actionKey: 'guest@example.com' }],
      [
        'a profile without its deployment',
        { providerDeploymentProfileVersion: undefined },
      ],
    ])('refuses %s before touching any count', async (_label, change) => {
      const before = await trial.snapshot()

      const claim = await admission.acquire({
        organizationId: trial.state.organization,
        propertyId: trial.state.property,
        lane: 'interactive',
        nowEpochMillis: NOW,
        operationProfileVersion: SCENARIO,
        providerDeploymentProfileVersion: DEPLOYMENT,
        latestDispatchEpochMillis: NOW + 30_000,
        actionKey: actionKeyOf('a'),
        ...change,
      })

      expect(claim).toEqual(refused)
      expect(await trial.snapshot()).toEqual(before)
    })

    it('admits a stage at its exact latest dispatch and refuses it a millisecond later', async () => {
      const atCutoff = await trial.classifier({
        at: NOW,
        latest: NOW,
        action: 'a',
        admission,
      })
      const late = await trial.writer({
        at: NOW + 1,
        latest: NOW,
        action: 'a',
        admission,
      })

      expect(atCutoff.ok).toBe(true)
      expect(late).toEqual(refused)
    })
  })
})
