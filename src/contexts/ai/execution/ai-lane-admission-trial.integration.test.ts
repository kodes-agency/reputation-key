import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import Redis from 'ioredis'
import { propertyId, userId } from '#/shared/domain/ids'
import {
  AI_BACKGROUND_DRAFT_RATE_PER_MINUTE,
  AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM,
} from '../domain/admission-lanes'
import {
  DEPLOYMENT,
  LEGACY_DRAFT,
  LEGACY_DRAFT_DEPLOYMENT,
  SCENARIO,
  TRIAL_NOW as NOW,
  WRITER,
  actionKeyOf,
  trialHarness,
  trialPolicy,
} from './ai-lane-admission-trial.test-fixtures'
import type { AiAdmissionClaim, AiAdmissionPort } from './ai-lane-admission.port.server'

// The timed six-action trial at one property (design C): two stages per action
// under a 12-call, six-action property limit, against today's six calls. Room in
// the account is ample here; account weight has its own suite.

const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379'
const SECOND = 1_000

describe('reply stage trial admission (real Redis)', () => {
  const redis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 })
  const trial = trialHarness(redis, trialPolicy({ usable: 10_000 }))
  const admission = trial.adapter()
  const current = trial.adapter({ policy: null })

  const settled = async (
    claim: Promise<AiAdmissionClaim>,
    port: AiAdmissionPort = admission,
  ) => trial.settle(port, await claim)

  /** One action: a classifier, then its first writer two seconds later. */
  const runAction = async (
    label: string,
    at: number,
    port: AiAdmissionPort = admission,
  ) => {
    const classifier = await settled(
      trial.classifier({ at, action: label, admission: port }),
      port,
    )
    if (!classifier.ok) return { classifier, writer: null }
    const writer = await settled(
      trial.writer({ at: at + 2 * SECOND, action: label, admission: port }),
      port,
    )
    return { classifier, writer }
  }

  const actionsHeld = (property = trial.state.property) =>
    redis.zcard(trial.keys.actions(property))
  const callsHeld = (property = trial.state.property) =>
    redis.zcard(trial.keys.propertyRate(property))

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

  it('admits six two-stage actions at seconds 0 to 50 with no capacity refusal', async () => {
    for (let index = 0; index < 6; index += 1) {
      const { classifier, writer } = await runAction(
        `action-${index}`,
        NOW + index * 10 * SECOND,
      )
      expect(classifier.ok).toBe(true)
      expect(writer?.ok).toBe(true)
    }
    expect(await callsHeld()).toBe(12)
    expect(await actionsHeld()).toBe(6)
  })

  it('refuses a seventh action at the property, before spending', async () => {
    for (let index = 0; index < 6; index += 1) {
      await runAction(`action-${index}`, NOW + index * 5 * SECOND)
    }
    // Twelve calls are used, so the seventh action is refused on calls and actions alike.
    await expect(
      trial.classifier({ at: NOW + 55 * SECOND, action: 'seventh', admission }),
    ).resolves.toMatchObject({ ok: false, code: 'admission_busy', scope: 'organization' })
  })

  it('limits actions separately from calls', async () => {
    const other = propertyId(randomUUID())
    for (let index = 0; index < 6; index += 1) {
      const claim = await settled(
        trial.writer({
          at: NOW + index,
          action: `writer-${index}`,
          property: other,
          admission,
        }),
      )
      expect(claim.ok).toBe(true)
    }

    const seventh = await trial.writer({
      at: NOW + 10,
      action: 'seventh',
      property: other,
      admission,
    })
    expect(seventh).toEqual({
      ok: false,
      code: 'admission_busy',
      retryAfterEpochMillis: NOW + 60_000,
      scope: 'property',
    })
    // A decision admitted before (its durable first stage) is a call, not an action.
    const reused = await settled(
      trial.writer({
        at: NOW + 11,
        action: 'seventh',
        already: true,
        property: other,
        admission,
      }),
    )
    expect(reused.ok).toBe(true)
    expect(await actionsHeld(other)).toBe(6)
    expect(await callsHeld(other)).toBe(7)
  })

  it('keeps interactive action headroom when calls still have capacity', async () => {
    for (let index = 0; index < 5; index += 1) {
      const claim = await settled(
        trial.writer({ at: NOW + index, action: `action-${index}`, admission }),
      )
      expect(claim.ok).toBe(true)
    }

    await expect(
      trial.writer({ at: NOW + 10, action: 'reserved', headroom: 1, admission }),
    ).resolves.toEqual({
      ok: false,
      code: 'admission_busy',
      retryAfterEpochMillis: NOW + 60 * SECOND,
      scope: 'property',
    })

    await expect(
      trial.writer({ at: NOW + 11, action: 'manager', admission }),
    ).resolves.toMatchObject({ ok: true })
  })

  it('keeps an action at its first minute when later stages arrive', async () => {
    await settled(trial.classifier({ at: NOW, action: 'a', admission }))
    await settled(trial.writer({ at: NOW + 40 * SECOND, action: 'a', admission }))

    expect(await redis.zscore(trial.keys.actions(), actionKeyOf('a'))).toBe(String(NOW))
  })

  describe('compared with today', () => {
    it('refuses the fourth action’s classifier at second 30 under the current limit', async () => {
      const outcomes: boolean[] = []
      for (let index = 0; index < 4; index += 1) {
        const at = NOW + index * 10 * SECOND
        const classifier = await settled(
          current.acquire({
            organizationId: trial.state.organization,
            propertyId: trial.state.property,
            lane: 'interactive',
            nowEpochMillis: at,
            operationProfileVersion: LEGACY_DRAFT,
            providerDeploymentProfileVersion: LEGACY_DRAFT_DEPLOYMENT,
          }),
          current,
        )
        outcomes.push(classifier.ok)
        if (!classifier.ok) break
        outcomes.push(
          (
            await settled(
              current.acquire({
                organizationId: trial.state.organization,
                propertyId: trial.state.property,
                lane: 'interactive',
                nowEpochMillis: at + 2 * SECOND,
              }),
              current,
            )
          ).ok,
        )
      }
      expect(outcomes).toEqual([true, true, true, true, true, true, false])
    })

    it('refuses new stage work without a trial policy and admits nothing for it', async () => {
      const before = await trial.snapshot()

      await expect(
        trial.classifier({ at: NOW, action: 'a', admission: current }),
      ).resolves.toEqual({
        ok: false,
        code: 'admission_unavailable',
      })
      expect(await trial.snapshot()).toEqual(before)
    })

    it('admits legacy profiles without a policy exactly as before', async () => {
      for (let index = 0; index < 6; index += 1) {
        const claim = await settled(
          current.acquire({
            organizationId: trial.state.organization,
            propertyId: trial.state.property,
            lane: 'interactive',
            nowEpochMillis: NOW + index,
            operationProfileVersion: LEGACY_DRAFT,
            providerDeploymentProfileVersion: LEGACY_DRAFT_DEPLOYMENT,
            actionKey: actionKeyOf('same'),
          }),
          current,
        )
        expect(claim.ok).toBe(true)
      }
      await expect(
        current.acquire({
          organizationId: trial.state.organization,
          propertyId: trial.state.property,
          lane: 'interactive',
          nowEpochMillis: NOW + 10,
        }),
      ).resolves.toMatchObject({ ok: false, scope: 'property' })
      // No action is recorded without a policy.
      expect(await redis.exists(trial.keys.actions())).toBe(0)
    })
  })

  it('counts each legacy interactive request as an action under the trial', async () => {
    for (let index = 0; index < 6; index += 1) {
      const claim = await settled(
        admission.acquire({
          organizationId: trial.state.organization,
          propertyId: trial.state.property,
          lane: 'interactive',
          nowEpochMillis: NOW + index,
        }),
      )
      expect(claim.ok).toBe(true)
    }
    expect(await actionsHeld()).toBe(6)
    await expect(
      trial.writer({ at: NOW + 10, action: 'new', admission }),
    ).resolves.toMatchObject({
      ok: false,
      scope: 'property',
    })
  })

  it('keeps the existing call limit for v2 drafts and their rewrites after warm-up', async () => {
    const draft = (at: number, action: string, rewrite = false) =>
      admission.acquire({
        organizationId: trial.state.organization,
        propertyId: trial.state.property,
        lane: 'interactive',
        nowEpochMillis: at,
        operationProfileVersion: LEGACY_DRAFT,
        providerDeploymentProfileVersion: LEGACY_DRAFT_DEPLOYMENT,
        actionKey: actionKeyOf(action),
        actionAlreadyAdmitted: rewrite,
      })

    for (let index = 0; index < 3; index += 1) {
      const action = `draft-${index}`
      const at = NOW + index * 10 * SECOND
      expect((await settled(draft(at, action))).ok).toBe(true)
      expect((await settled(draft(at + 2 * SECOND, action, true))).ok).toBe(true)
    }

    await expect(draft(NOW + 30 * SECOND, 'fourth')).resolves.toEqual({
      ok: false,
      code: 'admission_busy',
      retryAfterEpochMillis: NOW + 60 * SECOND,
      scope: 'property',
    })
  })

  it('leaves room for an interactive draft after five on-demand analyses', async () => {
    const analysis = (at: number) =>
      trial.analysis({
        at,
        lane: 'interactive',
        headroom: AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM,
        admission,
      })

    for (let index = 0; index < 5; index += 1) {
      expect((await settled(analysis(NOW + index))).ok).toBe(true)
    }

    await expect(analysis(NOW + 10)).resolves.toEqual({
      ok: false,
      code: 'admission_busy',
      retryAfterEpochMillis: NOW + 60 * SECOND,
      scope: 'property',
    })
    await expect(
      trial.classifier({ at: NOW + 11, action: 'manager', admission }),
    ).resolves.toMatchObject({ ok: true })
  })

  it('preserves legacy interactive capacity under a smaller staged action allowance', async () => {
    const smaller = trial.adapter({
      policy: trialPolicy({ usable: 10_000, propertyInteractiveActionsPerMinute: 4 }),
    })
    await trial.warm(smaller)

    for (let index = 0; index < 6; index += 1) {
      const claim = await settled(
        smaller.acquire({
          organizationId: trial.state.organization,
          propertyId: trial.state.property,
          lane: 'interactive',
          nowEpochMillis: NOW + index,
          operationProfileVersion: LEGACY_DRAFT,
          providerDeploymentProfileVersion: LEGACY_DRAFT_DEPLOYMENT,
          actionKey: actionKeyOf(`legacy-${index}`),
        }),
        smaller,
      )
      expect(claim.ok).toBe(true)
    }
  })

  it('takes an action on a promoted background writer’s first interactive admission', async () => {
    const background = await settled(
      trial.writer({ at: NOW, action: 'promoted', lane: 'background', admission }),
    )
    expect(background.ok).toBe(true)
    expect(await actionsHeld()).toBe(0)

    await settled(trial.writer({ at: NOW + SECOND, action: 'promoted', admission }))
    await settled(trial.writer({ at: NOW + 2 * SECOND, action: 'promoted', admission }))

    expect(await actionsHeld()).toBe(1)
    expect(await callsHeld()).toBe(2)
  })

  it('with one early repair, withholds the sixth classifier before spending', async () => {
    await runAction('action-0', NOW)
    const repair = await settled(
      trial.writer({ at: NOW + 4 * SECOND, action: 'action-0', admission }),
    )
    expect(repair.ok).toBe(true)
    for (let index = 1; index < 5; index += 1) {
      const { classifier, writer } = await runAction(
        `action-${index}`,
        NOW + index * 10 * SECOND,
      )
      expect(classifier.ok && writer?.ok).toBe(true)
    }
    expect(await callsHeld()).toBe(11)

    // One organization admission is left, but a classifier needs room for its writer.
    const sixth = await trial.classifier({
      at: NOW + 50 * SECOND,
      action: 'action-5',
      admission,
    })
    expect(sixth).toMatchObject({
      ok: false,
      code: 'admission_busy',
      scope: 'organization',
    })
    expect(await callsHeld()).toBe(11)
    expect(await trial.total()).toBe(5 * (12 + 20) + 20)
    // The one remaining call is still a writer's to take.
    expect(
      (await trial.writer({ at: NOW + 51 * SECOND, action: 'action-4', admission })).ok,
    ).toBe(true)
  })

  it('shares the organization limit with a second property', async () => {
    const second = propertyId(randomUUID())
    for (let index = 0; index < 5; index += 1) {
      await runAction(`first-${index}`, NOW + index * SECOND * 3)
    }
    await settled(trial.writer({ at: NOW + 15 * SECOND, action: 'first-4', admission }))
    expect(await callsHeld()).toBe(11)
    await expect(
      trial.classifier({
        at: NOW + 20 * SECOND,
        action: 'second-0',
        property: second,
        admission,
      }),
    ).resolves.toMatchObject({ ok: false, scope: 'organization' })
    expect(
      (
        await trial.writer({
          at: NOW + 21 * SECOND,
          action: 'second-0',
          property: second,
          admission,
        })
      ).ok,
    ).toBe(true)
  })

  it('frees a cancelled classifier’s weight but not its call', async () => {
    const claim = await trial.classifier({ at: NOW, action: 'a', admission })
    if (!claim.ok) throw new Error('expected admission')

    await admission.release({ admissionId: claim.admissionId, dispatch: 'not_sent' })

    expect(await trial.total()).toBe(0)
    expect(await callsHeld()).toBe(1)
    expect(await actionsHeld()).toBe(1)
  })

  it('agrees between two replicas on calls and actions', async () => {
    const replica = trial.adapter()
    for (let index = 0; index < 6; index += 1) {
      const port = index % 2 === 0 ? admission : replica
      const { classifier, writer } = await runAction(
        `action-${index}`,
        NOW + index * 10 * SECOND,
        port,
      )
      expect(classifier.ok && writer?.ok).toBe(true)
    }
    await expect(
      trial.writer({
        at: NOW + 55 * SECOND,
        action: 'x',
        property: propertyId(randomUUID()),
        admission: replica,
      }),
    ).resolves.toMatchObject({ ok: false, scope: 'organization' })
  })

  it('keeps the current property limit while the trial is not yet warm', async () => {
    await trial.clear()
    for (let index = 0; index < 6; index += 1) {
      const claim = await settled(
        admission.acquire({
          organizationId: trial.state.organization,
          propertyId: trial.state.property,
          lane: 'interactive',
          nowEpochMillis: NOW + index,
          actionKey: actionKeyOf('one-action'),
        }),
      )
      expect(claim.ok).toBe(true)
    }
    await expect(
      admission.acquire({
        organizationId: trial.state.organization,
        propertyId: trial.state.property,
        lane: 'interactive',
        nowEpochMillis: NOW + 10,
        actionKey: actionKeyOf('one-action'),
      }),
    ).resolves.toMatchObject({ ok: false, scope: 'property' })
  })

  describe('background draft actor headroom', () => {
    const actor = userId(`user-${randomUUID()}`)
    const draft = (operation: string, at: number, action: string) =>
      admission.acquire({
        organizationId: trial.state.organization,
        propertyId: trial.state.property,
        lane: 'background',
        nowEpochMillis: at,
        backgroundDraftActorUserId: actor,
        operationProfileVersion: operation,
        providerDeploymentProfileVersion: DEPLOYMENT,
        latestDispatchEpochMillis: at + 30_000,
        actionKey: actionKeyOf(action),
      })

    it('refuses a classifier that would leave the actor no writer, but not the writer', async () => {
      const cap = AI_BACKGROUND_DRAFT_RATE_PER_MINUTE.actor
      for (let index = 0; index < cap - 1; index += 1) {
        expect((await settled(draft(WRITER, NOW + index, `draft-${index}`))).ok).toBe(
          true,
        )
      }

      await expect(settled(draft(SCENARIO, NOW + 10, 'next'))).resolves.toMatchObject({
        ok: false,
        scope: 'organization',
      })
      expect((await settled(draft(WRITER, NOW + 11, 'next'))).ok).toBe(true)
    })

    it('admits background analysis under its unchanged limits', async () => {
      const claim = await settled(trial.analysis({ at: NOW, admission }))
      expect(claim.ok).toBe(true)
      expect(
        await redis.hget(trial.keys.weights, claim.ok ? claim.admissionId : ''),
      ).toBe('10')
    })
  })
})
