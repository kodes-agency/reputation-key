import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { setup, type Case } from './draft-delivery.test-fixtures'
import { createReplyEditorRead } from './reply-editor-inputs.server'
import { createDraftingInputs } from './drafting-inputs.server'
import type { DraftSession } from '#/shared/reply/draft-session'

describe('request under the exact displayed settings', () => {
  let f: Case
  beforeEach(async () => {
    f = await setup()
  })
  afterEach(async () => {
    await f?.rollBack()
  })
  async function subject(base = f.base) {
    const profile = vi.fn(async () => 1)
    const deps = {
      ...f,
      drafting: { grant: f.grant, classifier: f.classifier, clear: f.clear, profile },
    }
    const api = createDraftingInputs(deps)
    const detail = await createReplyEditorRead(deps)(
      { ...base, expectedReply: null, observedCycle: null },
      f.ctx,
    )
    const session: DraftSession = {
      v: 3,
      ...base,
      trigger: 'draft',
      voiceVersion: detail.voiceVersion,
      profileVersion: detail.profileVersion,
      catalogueVersion: detail.catalogueVersion,
      expectedReply: null,
      observedCycle: null,
      target: { kind: 'explicit', tag: 'es-Latn' },
      targetTag: 'es-Latn',
      preparation: 'explicit',
      requestKey: randomUUID(),
    }
    const read = (input: DraftSession) =>
      f.db.transaction((tx) => api.read(tx, input, f.ctx))
    return { profile, read, session }
  }
  it('does not expose local review content or look up a provider profile or grant', async () => {
    const { profile, read, session } = await subject()
    const result = await read(session)
    expect(result).toMatchObject({
      route: 'rating',
      replyInputVersion: session.replyInputVersion,
    })
    expect(result).not.toHaveProperty('voice')
    expect(result).not.toHaveProperty('observation')
    expect(f.grant).not.toHaveBeenCalled()
    expect(profile).not.toHaveBeenCalled()
    for (const change of [
      { profileVersion: 'e'.repeat(64) },
      { catalogueVersion: 'd'.repeat(64) },
      { override: 'praise' as const },
      { observedCycle: 1 },
      { expectedReply: { id: randomUUID(), stateRevision: 1 } },
    ])
      await expect(read({ ...session, ...change })).rejects.toMatchObject({
        code: 'invalid_transition',
      })
    await f.setSigner()
    await expect(read(session)).rejects.toMatchObject({ code: 'invalid_transition' })
  })
  it('cannot request a paid writer for a short phrase or select an unsupported combination', async () => {
    const base = await f.source({ text: 'Great haircut!', languageCode: 'en' })
    const { read, session } = await subject(base)
    expect(await read(session)).toMatchObject({ route: 'short_phrase' })
    await expect(read({ ...session, override: 'money' })).rejects.toMatchObject({
      code: 'invalid_transition',
    })
  })
})
