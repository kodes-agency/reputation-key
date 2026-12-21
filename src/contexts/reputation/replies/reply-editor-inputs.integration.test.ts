import { setup, type Case } from './draft-delivery.test-fixtures'
import { describe, it, afterEach, beforeEach, expect } from 'vitest'
import { eq } from 'drizzle-orm'
import { properties } from '#/shared/db/schema/property.schema'
import { createReplyEditorRead } from './reply-editor-inputs.server'

describe('opaque editor inputs for exactly one review and saved predecessor', () => {
  let f: Case
  beforeEach(async () => {
    f = await setup()
  })
  afterEach(async () => {
    await f?.rollBack()
  })
  it('does not need consent for local wording; observes an absent directory, signer and language change without exposing them', async () => {
    const snapshot = createReplyEditorRead(f)
    const req = { ...f.base, expectedReply: null, observedCycle: null }
    const first = await snapshot(req, f.ctx)
    expect(first).toMatchObject({
      route: 'rating',
      guestLanguage: null,
      expectedReply: null,
      action: null,
    })
    expect(first.voiceVersion).toMatch(/^[a-f0-9]{64}$/u)
    expect(first.profileVersion).toMatch(/^[a-f0-9]{64}$/u)
    expect(first.targets).toContain('en-Latn')
    const signer = await f.setSigner()
    const second = await snapshot(req, f.ctx)
    expect(second.voiceVersion).not.toBe(first.voiceVersion)
    expect(second.profileVersion).toBe(first.profileVersion)
    expect(JSON.stringify(second)).not.toContain(signer)
    expect(JSON.stringify(second)).not.toContain('Maya')
    await f.db
      .update(properties)
      .set({ defaultReplyLanguage: 'es-Latn' })
      .where(eq(properties.id, f.property))
    const third = await snapshot(req, f.ctx)
    expect(third.profileVersion).not.toBe(first.profileVersion)
    expect(third.defaultTarget).toEqual({ kind: 'property_default' })
    expect(third.guestLanguage).toBeNull()
    expect(f.grant).not.toHaveBeenCalled()
  })
  it('withholds a stale review, exposes only verified target choices and never validates a displaced draft', async () => {
    const snapshot = createReplyEditorRead(f)
    const original = await f.source({ text: 'Great haircut!', languageCode: null })
    const req = { ...original, expectedReply: null, observedCycle: null }
    expect(await snapshot(req, f.ctx)).toMatchObject({
      route: 'short_phrase',
      guestLanguage: null,
      localReason: 'choose_language',
    })
    const next = await f.source({ text: 'Great haircut?' })
    await expect(snapshot(req, f.ctx)).rejects.toMatchObject({
      code: 'invalid_transition',
    })
    expect(await snapshot({ ...req, ...next }, f.ctx)).toMatchObject({
      route: 'manual',
      targets: [],
    })
    const edit = await f.perform({ ...f.manual('My words'), ...next })
    await expect(snapshot({ ...req, ...next }, f.ctx)).rejects.toMatchObject({
      code: 'invalid_transition',
    })
    const held = { ...next, expectedReply: edit.expectedReply, observedCycle: 0 }
    const current = await snapshot(held, f.ctx)
    expect(current.action).toMatchObject({
      origin: 'manual',
      decision: { kind: 'submit' },
      expectedReply: edit.expectedReply,
      expectedInputVersion: next.replyInputVersion,
    })
    f.authority.authorize.mockResolvedValue(false)
    await expect(snapshot(held, f.ctx)).rejects.toMatchObject({ code: 'forbidden' })
  })
})
