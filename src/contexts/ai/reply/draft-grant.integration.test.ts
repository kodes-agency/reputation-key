import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { it, describe, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  aiExecutionControlHeads,
  aiPropertyProcessingProfiles,
  properties,
} from '#/shared/db/schema'
import { stageDatabaseFixture } from '../execution/reply-stage.test-fixtures'
import { readDraftAuthority } from './draft-grant.server'
import { ACTIVE_AI_RUNTIME_POLICY } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { REPLY_DRAFTING_V3 } from '#/shared/domain/reply-drafting-v3'

describe('active drafting authority at issue and acceptance', () => {
  let f: Awaited<ReturnType<typeof stageDatabaseFixture>>
  const authorize = vi.fn(async (): Promise<false | { expiresAtEpochMillis: null }> => ({
    expiresAtEpochMillis: null,
  }))
  beforeEach(async () => {
    f = await stageDatabaseFixture('authority-' + randomUUID())
    authorize.mockReset()
  })
  afterEach(async () => {
    await f?.fixture.remove()
  })
  function read(sourceEpoch = 1, policy = f.policy) {
    return f.db.transaction(async (tx) => {
      await tx.execute(sql`set local statement_timeout = '1s'`)
      return readDraftAuthority(
        tx,
        { authorize, policy, now: f.nowDate },
        {
          actor: { userId: f.actor, role: 'AccountAdmin', organizationId: f.org },
          facts: { organizationId: f.org, propertyId: f.property, sourceEpoch },
        },
      )
    })
  }
  it.each([
    'global',
    'provider:' + REPLY_DRAFTING_V3.deployment,
    'capability:reply_drafting',
  ])('backs out of the entire read immediately if a stop owns %s', async (scope) => {
    const initial = await read()
    expect(initial).not.toBeNull()
    await f.db.transaction(async (owner) => {
      const [target] = await owner
        .select()
        .from(aiExecutionControlHeads)
        .where(eq(aiExecutionControlHeads.scopeKey, scope))
        .for('update')
      expect(target).toBeDefined()
      // The stopping transaction may still need the same Reply. Missing
      // controls would look permanent and must not trigger disposal here.
      await expect(read()).rejects.toMatchObject({ cause: { code: '55P03' } })
    })
    expect(await read()).toEqual(initial)
  })
  it('checks compatible notices, control stops, source and property access even with prior consent', async () => {
    const snapshot = await read()
    expect(snapshot?.grant).toEqual({
      authorizationLineageId: f.fixture.authorizationLineageId,
      replyDraftingEpoch: 1,
      authorizedSourceEpoch: 1,
    })
    expect(snapshot?.profile).toMatchObject({
      sourceEpoch: 1,
      profileVersion: 1,
      countryCode: 'US',
    })
    expect(authorize).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        consent: {
          subjectType: 'property',
          subjectId: f.property,
          purpose: 'ai.generate_reply',
          expectedFence: expect.objectContaining({
            authorizationLineageId: f.fixture.authorizationLineageId,
            servedExecution: expect.objectContaining({
              runtimeProfileVersion: REPLY_DRAFTING_V3.runtime,
            }),
          }),
        },
      }),
      f.nowDate(),
    )
    authorize.mockResolvedValueOnce(false)
    expect(await read()).toBeNull()
    expect(await read(2)).toBeNull()
    expect(await read(1, ACTIVE_AI_RUNTIME_POLICY)).toBeNull()
    await f.fixture.setCapabilityControl({
      executionState: 'killed',
      admissionState: 'draining',
    })
    expect(await read()).toBeNull()
    await f.fixture.setCapabilityControl({
      executionState: 'enabled',
      admissionState: 'accepting',
    })
    expect((await read())?.stopFence).not.toEqual(snapshot?.stopFence)
  })
  it('exposes an epoch move and refuses revocation without consulting any future grant', async () => {
    const old = await read()
    await f.fixture.changeConsent('move_reply_drafting_epoch')
    expect((await read())?.grant).toEqual({ ...old?.grant, replyDraftingEpoch: 2 })
    await f.fixture.changeConsent('revoke')
    expect(await read()).toBeNull()
  })
  it('will not refresh or silently change the processing profile while verifying delivery', async () => {
    await f.db
      .update(properties)
      .set({ timezone: 'America/Chicago' })
      .where(eq(properties.id, f.property))
    expect(await read()).toBeNull()
    const [original] = await f.db
      .select()
      .from(aiPropertyProcessingProfiles)
      .where(eq(aiPropertyProcessingProfiles.propertyId, f.property))
    expect(original?.timezone).toBe('America/New_York')
  })
})
