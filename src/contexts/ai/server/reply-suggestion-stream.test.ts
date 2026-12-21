import { beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { DraftCommand } from '#/shared/reply/draft-session'
import { generateReplySuggestionFn } from './reply-suggestion'
import { generateReplySuggestionStreamFn } from './reply-suggestion-stream'
import { manageReplyDraftingRequests } from '../reply/requests.server'
import type { GenerateReplySuggestionDependencies } from '../reply/reply-suggestion-contract.server'

const mocks = vi.hoisted(() => ({
  tenant: vi.fn(),
  source: vi.fn(),
  revision: vi.fn(),
  policy: vi.fn(),
  reviewed: vi.fn<(scope: { organizationId: string; propertyId: string }) => boolean>(),
  generate: vi.fn(),
  ordinary: vi.fn(),
  dispatch: vi.fn(),
  disconnect: vi.fn(),
  installed: false,
  signal: new AbortController().signal,
}))
vi.mock('@tanstack/react-start', () => ({
  createServerFn: (options: { method: string }) => {
    let parse: (value: unknown) => unknown
    const builder = {
      validator(schema: { parse(value: unknown): unknown }) {
        parse = (value) => schema.parse(value)
        return builder
      },
      handler(handler: (input: { data: unknown }) => Promise<unknown>) {
        return (input: { data: unknown }) => {
          expect(options.method).toBe('POST')
          return handler({ data: parse(input.data) })
        }
      },
    }
    return builder
  },
}))
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => ({ signal: mocks.signal }),
}))
vi.mock('#/shared/observability/traced-server-fn', () => ({
  tracedHandler: (handler: unknown) => handler,
}))
vi.mock('#/shared/http/no-store.server', () => ({ disableResponseCaching: vi.fn() }))
vi.mock('#/composition', () => ({
  getContainer: () => ({
    reviewPublicApi: {
      aiReviewSource: {
        readCurrentSource: mocks.source,
        readReplyStateRevision: mocks.revision,
      },
    },
    aiPublicApi: {
      generateReplySuggestion: mocks.generate,
      usesReviewedDrafts: mocks.installed ? mocks.reviewed : undefined,
      draftSessions: mocks.installed
        ? {
            dispatch: mocks.dispatch,
            disconnect: mocks.disconnect,
            ordinary: mocks.ordinary,
          }
        : undefined,
    },
  }),
}))
vi.mock('#/shared/auth/headers', () => ({
  headersFromContext: async () => new Headers(),
}))
vi.mock('#/shared/auth/middleware', () => ({ resolveTenantContext: mocks.tenant }))
vi.mock('#/shared/auth/execution-policy', () => ({
  requireExecutionAllowed: mocks.policy,
}))

const data = {
  reviewId: '72000000-0000-4000-8000-000000000102',
  tone: 'professional' as const,
  targetLanguage: { kind: 'property_default' as const },
  idempotencyKey: '72000000-0000-4000-8000-000000000103',
  intent: 'explicit' as const,
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.installed = false
  mocks.tenant.mockResolvedValue({ organizationId: 'tenant', userId: 'manager' })
  mocks.source.mockResolvedValue({
    status: 'available',
    source: { propertyId: 'property', sourceEpoch: 2, sourceRevision: 3 },
  })
  mocks.revision.mockResolvedValue(4)
  mocks.generate.mockResolvedValue({
    status: 'unavailable',
    code: 'busy',
    retryAfterEpochMillis: 123,
  })
})
describe('authenticated drafting POST stream', () => {
  it('passes explicit undefined options through validation, the real dedupe wrapper and NDJSON', async () => {
    const execute = vi.fn(async () => ({
      status: 'unavailable' as const,
      code: 'busy' as const,
      retryAfterEpochMillis: 123,
    }))
    mocks.generate.mockImplementation(
      manageReplyDraftingRequests(
        {} as GenerateReplySuggestionDependencies,
        { parentOperationId: null, rewriteOrdinal: 0, rewriteIssues: [] },
        execute,
      ),
    )
    const response = await generateReplySuggestionStreamFn({
      data: { ...data, variation: undefined, length: undefined, maxWords: undefined },
    })
    expect(JSON.parse((await response.text()).trim())).toEqual({
      step: 'refused',
      reason: 'busy',
      retryAfterEpochMillis: 123,
      sequence: 1,
    })
    expect(execute).toHaveBeenCalledOnce()
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        variation: undefined,
        length: undefined,
        maxWords: undefined,
      }),
    )
  })
  it('uses tenant-derived scope, current source/reply revisions and the same execution policy', async () => {
    const response = await generateReplySuggestionStreamFn({ data })
    expect(await response.text()).toContain('"reason":"busy"')
    expect(mocks.policy).toHaveBeenCalledWith({
      actor: { organizationId: 'tenant', userId: 'manager' },
      action: 'ai.reply.generate',
      propertyId: 'property',
    })
    expect(mocks.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'tenant',
        propertyId: 'property',
        actorUserId: 'manager',
        expectedSourceEpoch: 2,
        expectedSourceRevision: 3,
        expectedBaseReplyStateRevision: 4,
        onProgress: expect.any(Function),
      }),
    )
  })
  it.each(['tenant', 'policy'] as const)(
    'performs no generation after %s authorization fails',
    async (gate) => {
      mocks[gate].mockRejectedValue(new Error('denied'))
      await expect(generateReplySuggestionStreamFn({ data })).rejects.toThrow(
        'Internal server error',
      )
      expect(mocks.generate).not.toHaveBeenCalled()
    },
  )
  it('quietly defers background outcomes and rejects client scope/contract injection', async () => {
    const response = await generateReplySuggestionStreamFn({
      data: { ...data, intent: 'background' },
    })
    expect(await response.text()).toContain('"step":"deferred"')
    expect(() =>
      generateReplySuggestionStreamFn({
        data: { ...data, organizationId: 'other' } as never,
      }),
    ).toThrow(/Unrecognized key/u)
  })
})

function editing(propertyId: string, reviewId: string) {
  return {
    v: 3,
    kind: 'start',
    nonce: randomUUID(),
    generation: 1,
    requestKey: randomUUID(),
    reviewId,
    propertyId,
    replyInputVersion: randomUUID(),
    expectedReply: null,
    observedCycle: null,
    voiceVersion: 'a'.repeat(64),
    profileVersion: 'b'.repeat(64),
    catalogueVersion: 'c'.repeat(64),
    target: { kind: 'review_language' },
    targetTag: null,
    preparation: 'explicit',
    trigger: 'draft',
  } as const
}

const commands = [
  'start',
  'join',
  'reattach',
  'promote',
  'choose_template',
  'detach',
] as const
function draftCommand(kind: DraftCommand['kind']): DraftCommand {
  const command = editing(randomUUID(), randomUUID())
  return kind === 'reattach'
    ? { ...command, kind, generation: 2 }
    : kind === 'choose_template'
      ? { ...command, kind, position: 0 as const }
      : { ...command, kind }
}

describe('the installed draft service', () => {
  beforeEach(() => {
    mocks.installed = true
    mocks.reviewed.mockReturnValue(true)
  })
  it.each(commands)(
    'passes authenticated %s and its exact versions to both transports',
    async (kind) => {
      const request = draftCommand(kind)
      const { nonce, generation, propertyId } = request
      const ack = { state: 'unavailable', nonce, generation }
      const control = { status: 'control', ...ack }
      mocks.ordinary.mockResolvedValue(control)
      mocks.dispatch.mockResolvedValue(ack)
      const actor = { organizationId: 'tenant', userId: 'manager' }
      const response = await generateReplySuggestionStreamFn({ data: request })
      expect(await response.json()).toEqual({ v: 3, sequence: 1, event: control })
      expect(await generateReplySuggestionFn({ data: request })).toEqual(control)
      expect(mocks.policy.mock.calls).toEqual([
        [{ actor, propertyId, action: 'reply.manage' }],
        [{ actor, propertyId, action: 'reply.manage' }],
      ])
      expect(mocks.dispatch).toHaveBeenCalledWith(
        request,
        actor,
        expect.objectContaining({ terminal: expect.any(Function) }),
      )
      expect(mocks.ordinary).toHaveBeenCalledWith(request, actor, mocks.signal)
      expect(mocks.source).not.toHaveBeenCalled()
      expect(mocks.generate).not.toHaveBeenCalled()
    },
  )
  it.each(commands)(
    'checks reply.manage but never dispatches unlisted %s',
    async (kind) => {
      const request = draftCommand(kind)
      const { propertyId, nonce, generation } = request
      const actor = { organizationId: 'other', userId: 'manager' }
      mocks.tenant.mockResolvedValue(actor)
      mocks.reviewed.mockImplementation(
        (scope) => scope.organizationId === 'tenant' && scope.propertyId === propertyId,
      )
      expect(await generateReplySuggestionFn({ data: request })).toEqual({
        status: 'unavailable',
        reason: 'unavailable',
      })
      const response = await generateReplySuggestionStreamFn({ data: request })
      expect(await response.json()).toEqual({
        v: 3,
        sequence: 1,
        event: { status: 'control', state: 'unavailable', nonce, generation },
      })
      expect(mocks.policy.mock.calls).toEqual([
        [{ actor, propertyId, action: 'reply.manage' }],
        [{ actor, propertyId, action: 'reply.manage' }],
      ])
      expect(mocks.reviewed).toHaveBeenCalledWith({ organizationId: 'other', propertyId })
      expect(mocks.dispatch).not.toHaveBeenCalled()
      expect(mocks.disconnect).not.toHaveBeenCalled()
      expect(mocks.ordinary).not.toHaveBeenCalled()
      expect(mocks.generate).not.toHaveBeenCalled()
    },
  )

  it('refuses denied permissions before disclosing the rollout through either transport', async () => {
    mocks.policy.mockRejectedValue(new Error('denied'))
    const { intent: _intent, ...ordinary } = data
    const command = draftCommand('start')
    await expect(generateReplySuggestionFn({ data: ordinary })).rejects.toThrow(
      'Internal server error',
    )
    await expect(generateReplySuggestionStreamFn({ data })).rejects.toThrow(
      'Internal server error',
    )
    await expect(generateReplySuggestionFn({ data: command })).rejects.toThrow(
      'Internal server error',
    )
    await expect(generateReplySuggestionStreamFn({ data: command })).rejects.toThrow(
      'Internal server error',
    )
    expect(mocks.source).toHaveBeenCalledTimes(2)
    expect(mocks.policy).toHaveBeenCalledTimes(4)
    expect(mocks.reviewed).not.toHaveBeenCalled()
    expect(mocks.dispatch).not.toHaveBeenCalled()
    expect(mocks.ordinary).not.toHaveBeenCalled()
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('routes old clients by the stored property across a mixed rollout and rollback', async () => {
    const listed = randomUUID()
    const unlisted = randomUUID()
    const { intent: _intent, ...ordinary } = data
    mocks.reviewed.mockImplementation(
      (scope) => scope.organizationId === 'tenant' && scope.propertyId === listed,
    )
    for (const propertyId of [listed, unlisted, listed]) {
      mocks.source.mockResolvedValue({
        status: 'available',
        source: { propertyId, sourceEpoch: 2, sourceRevision: 3 },
      })
      const reason = propertyId === listed ? 'policy_unavailable' : 'busy'
      const response = await generateReplySuggestionStreamFn({ data })
      expect(await response.json()).toMatchObject({ step: 'refused', reason })
      expect(await generateReplySuggestionFn({ data: ordinary })).toMatchObject({
        status: 'unavailable',
        code: reason,
      })
      expect(mocks.policy).toHaveBeenLastCalledWith({
        actor: { organizationId: 'tenant', userId: 'manager' },
        action: 'ai.reply.generate',
        propertyId,
      })
    }
    expect(mocks.source).toHaveBeenCalledTimes(6)
    expect(mocks.policy).toHaveBeenCalledTimes(6)
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    for (const [request] of mocks.generate.mock.calls) {
      expect(request).toMatchObject({ organizationId: 'tenant', propertyId: unlisted })
    }
    mocks.reviewed.mockReturnValue(false)
    expect(await generateReplySuggestionFn({ data: ordinary })).toMatchObject({
      status: 'unavailable',
      code: 'busy',
    })
    expect(mocks.generate).toHaveBeenLastCalledWith(
      expect.objectContaining({ organizationId: 'tenant', propertyId: listed }),
    )
    expect(mocks.dispatch).not.toHaveBeenCalled()
    expect(mocks.ordinary).not.toHaveBeenCalled()
  })

  it('refuses background and local legacy requests after checking their own permissions', async () => {
    const background = await generateReplySuggestionStreamFn({
      data: { ...data, intent: 'background' },
    })
    expect(await background.json()).toMatchObject({ step: 'deferred' })
    const { intent: _intent, ...ordinary } = data
    expect(
      await generateReplySuggestionFn({ data: { ...ordinary, templateOnly: true } }),
    ).toMatchObject({
      status: 'unavailable',
      code: 'policy_unavailable',
    })
    const actor = { organizationId: 'tenant', userId: 'manager' }
    expect(mocks.policy.mock.calls).toEqual([
      [{ actor, action: 'ai.reply.generate', propertyId: 'property' }],
      [{ actor, action: 'reply.manage', propertyId: 'property' }],
    ])
    expect(mocks.generate).not.toHaveBeenCalled()
  })
  it('discards an extra field or thrown provider message at the ordinary boundary', async () => {
    mocks.ordinary
      .mockResolvedValueOnce({
        status: 'cancelled',
        reason: 'cancelled',
        details: 'private',
      })
      .mockRejectedValueOnce(Error('private'))
    for (let i = 0; i < 2; i++)
      expect(
        await generateReplySuggestionFn({ data: editing(randomUUID(), randomUUID()) }),
      ).toEqual({ status: 'unavailable', reason: 'unavailable' })
  })
  it('does not send an old client to the former writer', async () => {
    const stream = await generateReplySuggestionStreamFn({ data })
    expect(await stream.text()).toContain('refused')
    const { intent: _intent, ...request } = data
    expect(await generateReplySuggestionFn({ data: request })).toMatchObject({
      status: 'unavailable',
      code: 'policy_unavailable',
    })
    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.dispatch).not.toHaveBeenCalled()
    expect(mocks.ordinary).not.toHaveBeenCalled()
  })
})
