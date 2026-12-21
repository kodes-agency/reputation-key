// The registered v3 reply handlers over the same synthetic session as
// draft-channels: real ordinary and stream server functions, real Start request
// context, real session owners, SQL ledger and fake paid connector. Only the
// signed-in member, the execution-policy gate and the container are scoped
// test doubles.
import {
  faultyOutput,
  pending,
  scenario,
  type DraftScenario,
} from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  openDraftPreviewChannel,
  type DraftPreviewTransport,
} from '#/contexts/reputation/replies/ui/composer/draft-preview-channel'
import {
  createDraftSessionService,
  type DraftSessionService,
} from '#/contexts/ai/reply/draft-sessions.server'
import type { AuthContext } from '#/shared/domain/auth-context'
import { userId as asUser } from '#/shared/domain/ids'
import { moneyDecision, moneyOutput } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import {
  draftResultSchema,
  draftStreamFrameSchema,
  type DraftCommand,
  type DraftEvent,
  type DraftStart,
} from '#/shared/reply/draft-session'
import { respond } from '#/shared/testing/server-function-request'

const MEMBER_HEADER = 'x-draft-test-member'
const auth = vi.hoisted(() => ({
  members: new Map<string, AuthContext>(),
  process: { sessions: undefined as DraftSessionService | undefined },
  reviewed: vi.fn<(scope: { organizationId: string; propertyId: string }) => boolean>(),
  policy: vi.fn(async (_input: unknown): Promise<void> => {}),
}))

vi.mock(
  '@tanstack/react-start',
  async () => (await import('#/shared/testing/compiled-server-fns')).startServerBuild,
)
vi.mock('#/composition', () => ({
  getContainer: () => ({
    aiPublicApi: {
      draftSessions: auth.process.sessions,
      usesReviewedDrafts: auth.reviewed,
    },
  }),
}))
vi.mock(import('#/shared/auth/middleware'), async (load) => ({
  ...(await load()),
  resolveTenantContext: async (headers: Headers) => {
    const member = auth.members.get(headers.get('x-draft-test-member') ?? '')
    if (!member) throw new Error('signed out')
    return member
  },
}))
vi.mock(import('#/shared/auth/execution-policy'), async (load) => ({
  ...(await load()),
  requireExecutionAllowed: (input) => auth.policy(input),
}))

import { generateReplySuggestionFn } from '#/contexts/ai/server/reply-suggestion'
import { generateReplySuggestionStreamFn } from '#/contexts/ai/server/reply-suggestion-stream'

/** Internal names that must never reach either browser transport. */
// Ciphertext is random. The strict result schema checks its purpose. Scan
// public keys and copy, where an internal field or provider string is a leak.
const visible = (message: unknown) =>
  JSON.stringify(message, (key, value) => (key === 'credential' ? undefined : value))
const LEAK =
  /operationId|decisionId|mainPoint|sentences|topic|innerProof|measurement|provenance|usage|admission|requestKey|organizationId|userId|actualMicros|personal@|GPT/i

/** Signs `member` in for the requests that carry its header. */
function signIn(member: AuthContext) {
  const token = randomUUID()
  auth.members.set(token, member)
  return { headers: { [MEMBER_HEADER]: token } }
}

/** Installs the scenario's owner map as this web process's draft sessions. */
async function installed(answers?: unknown[]) {
  const t = await scenario(answers)
  auth.policy.mockReset()
  auth.policy.mockResolvedValue(undefined)
  auth.process.sessions = t.api
  auth.reviewed.mockImplementation(
    (scope) =>
      scope.organizationId === t.actor.organizationId &&
      scope.propertyId === t.typed.propertyId,
  )
  return t
}

async function called<T>(member: AuthContext, call: () => Promise<T>): Promise<T> {
  const answer = await respond(null, call, signIn(member))
  if (!answer.ok) throw answer.error
  return answer.value
}

const ordinary = (member: AuthContext, command: DraftCommand) =>
  called(member, () => generateReplySuggestionFn({ data: command }))
const streamed = (member: AuthContext, command: DraftCommand) =>
  called(member, () => generateReplySuggestionStreamFn({ data: command }))

/** The browser channel over the registered stream handler. */
const through =
  (member: AuthContext): DraftPreviewTransport =>
  (command) =>
    streamed(member, command)

/** Every raw line is one strict frame, in order, with nothing internal. */
async function frames(response: Response): Promise<DraftEvent[]> {
  const lines = (await response.text())
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as unknown)
  lines.forEach((line, index) => {
    expect(draftStreamFrameSchema.parse(line)).toEqual(line)
    expect(line).toMatchObject({ v: 3, sequence: index + 1 })
  })
  expect(visible(lines)).not.toMatch(LEAK)
  return lines.map((line) => draftStreamFrameSchema.parse(line).event)
}

/** A whole ordinary answer: a fresh strict object with nothing internal. */
function strictResult(value: unknown) {
  expect(draftResultSchema.parse(value)).toEqual(value)
  expect(visible(value)).not.toMatch(LEAK)
  return draftResultSchema.parse(value)
}

const terminals = (events: ReadonlyArray<DraftEvent>) =>
  events.filter((e) => e.status !== 'progress' && e.status !== 'control')
const previews = (events: ReadonlyArray<DraftEvent>) =>
  events.filter((e) => e.status === 'writer_preview' || e.status === 'local_preview')

function blockWriter(t: DraftScenario, stage = 2, afterSend = false) {
  const block = pending(),
    inside = pending()
  const gate = afterSend ? t.transmitted : t.intercept
  gate.mockImplementation(async (n) => {
    if (n !== stage) return
    inside.release()
    await block.pause
  })
  return { started: inside.pause, release: block.release }
}

const control = (command: DraftStart, kind: 'promote' | 'detach', generation = 1) =>
  ({ ...command, kind, generation }) as const

describe.sequential('registered v3 reply handlers on a live owner', () => {
  it('rolls back both transports without creating a draft operation', async () => {
    const t = await installed()
    try {
      const first = await ordinary(t.actor, t.typed)
      expect(first).toMatchObject({ status: 'writer_preview' })
      expect(t.sent).toHaveLength(2)
      auth.reviewed.mockReturnValue(false)
      const fresh = { ...t.typed, requestKey: randomUUID(), nonce: randomUUID() }
      expect(await ordinary(t.actor, fresh)).toEqual({
        status: 'unavailable',
        reason: 'unavailable',
      })
      expect(await frames(await streamed(t.actor, fresh))).toEqual([
        { status: 'control', state: 'unavailable', nonce: fresh.nonce, generation: 1 },
      ])
      expect(t.sent).toHaveLength(2)
      expect(await t.rows()).toHaveLength(2)
      expect(t.measure).toHaveBeenCalledOnce()
    } finally {
      await t.close()
    }
  })

  it('serves the ordinary handler under reply.manage for the signed-in actor and never repeats paid work on replay', async () => {
    const t = await installed()
    try {
      auth.policy.mockRejectedValueOnce(new Error('scope_denied'))
      await expect(ordinary(t.actor, t.typed)).rejects.toThrow('Internal server error')
      expect(t.sent).toHaveLength(0)
      expect(await t.rows()).toHaveLength(0)
      const reply = strictResult(await ordinary(t.actor, t.typed))
      expect(reply).toMatchObject({
        status: 'writer_preview',
        scenario: 'money',
        voiceVersion: t.typed.voiceVersion,
        profileVersion: t.typed.profileVersion,
        credential: expect.stringMatching(/^rv1\.writer-preview-v1\./),
      })
      expect(auth.policy.mock.calls).toEqual([
        [{ actor: t.actor, action: 'reply.manage', propertyId: t.typed.propertyId }],
        [{ actor: t.actor, action: 'reply.manage', propertyId: t.typed.propertyId }],
      ])
      expect(await ordinary(t.actor, t.typed)).toEqual({
        status: 'unavailable',
        reason: 'in_progress',
      })
      expect(t.sent).toHaveLength(2)
      expect(await t.rows()).toHaveLength(2)
      expect(t.measure).toHaveBeenCalledOnce()
      expect(t.outcome.mock.calls.map(([record]) => record.endState)).toEqual([
        'delivered_writer',
        'unavailable',
      ])
    } finally {
      await t.close()
    }
  })

  it('streams one acknowledgement, ordered progress and exactly one terminal', async () => {
    const t = await installed()
    try {
      const events = await frames(await streamed(t.actor, t.typed))
      expect(events[0]).toEqual({
        status: 'control',
        state: 'attached',
        nonce: t.typed.nonce,
        generation: 1,
      })
      expect(terminals(events)).toHaveLength(1)
      expect(events.at(-1)).toMatchObject({
        status: 'writer_preview',
        scenario: 'money',
        replyInputVersion: t.typed.replyInputVersion,
      })
      expect(events.slice(1, -1).every((e) => e.status === 'progress')).toBe(true)
      expect(t.sent).toHaveLength(2)
      expect(t.measure).toHaveBeenCalledOnce()
    } finally {
      await t.close()
    }
  })

  it('returns a refusal on both transports as the bare allowlisted end', async () => {
    const refusal = [
      moneyDecision,
      {
        ...moneyOutput,
        replyText:
          'Contact us directly at personal@example.test about the payment concern.',
      },
    ]
    for (const transport of ['ordinary', 'stream'] as const) {
      const t = await installed(refusal)
      try {
        const end =
          transport === 'ordinary'
            ? strictResult(await ordinary(t.actor, t.typed))
            : (await frames(await streamed(t.actor, t.typed))).at(-1)
        expect(end).toMatchObject({ status: 'unavailable', reason: expect.any(String) })
        expect(Object.keys(end ?? {})).toEqual(
          expect.not.arrayContaining([
            expect.not.stringMatching(/^(status|reason|retryAt)$/),
          ]),
        )
        expect(t.sent).toHaveLength(2)
      } finally {
        await t.close()
      }
    }
  })

  it('offers position zero on the ordinary handler and checks that one choice once', async () => {
    const t = await installed([moneyDecision, faultyOutput, faultyOutput])
    try {
      expect(await ordinary(t.actor, t.typed)).toEqual({
        status: 'control',
        state: 'template_available',
        nonce: t.typed.nonce,
        generation: 1,
      })
      const choose = { ...t.typed, kind: 'choose_template', position: 0 } as const
      expect(
        strictResult(await ordinary(t.actor, { ...choose, nonce: randomUUID() })),
      ).toMatchObject({ status: 'control', state: 'unavailable' })
      expect(strictResult(await ordinary(t.actor, choose))).toMatchObject({
        status: 'local_preview',
        scenario: 'money',
        reason: 'explicit_template',
        credential: expect.stringMatching(/^rv1\.local-preview-v1\./),
      })
      expect(await ordinary(t.actor, choose)).toMatchObject({
        status: 'control',
        state: 'unavailable',
      })
      expect(t.sent).toHaveLength(3)
      expect(t.measure).toHaveBeenCalledOnce()
      expect(t.outcome).toHaveBeenCalledWith(
        expect.objectContaining({ endState: 'delivered_local' }),
      )
    } finally {
      await t.close()
    }
  })

  it('keeps the stream offer content-free until the explicit choice returns the checked template', async () => {
    const t = await installed([moneyDecision, faultyOutput, faultyOutput])
    try {
      const c = openDraftPreviewChannel(through(t.actor), t.typed, (e) =>
        t.events.push(e),
      )
      await vi.waitFor(
        () =>
          expect(t.events).toContainEqual(
            expect.objectContaining({ state: 'template_available' }),
          ),
        { timeout: 3200 },
      )
      expect(JSON.stringify(t.events)).not.toMatch(
        /credential|text|scenario|money|payment|privacy/i,
      )
      expect((await c.chooseTemplate()).state).toBe('in_progress')
      await c.done
      expect(terminals(t.events)).toEqual([
        expect.objectContaining({ status: 'local_preview', reason: 'explicit_template' }),
      ])
      expect(t.sent).toHaveLength(3)
    } finally {
      await t.close()
    }
  })

  it('repairs a refused writer answer once and settles each admitted attempt once', async () => {
    const t = await installed([moneyDecision, faultyOutput, moneyOutput])
    try {
      const events = await frames(await streamed(t.actor, t.typed))
      expect(terminals(events)).toEqual([
        expect.objectContaining({ status: 'writer_preview', scenario: 'money' }),
      ])
      expect(t.sent).toHaveLength(3)
      const rows = await t.rows()
      expect(rows).toHaveLength(3)
      expect(rows.every((row) => row.draftSettlement !== null)).toBe(true)
      expect(t.measure).toHaveBeenCalledOnce()
      expect(t.outcome).toHaveBeenCalledOnce()
      expect(t.outcome).toHaveBeenCalledWith(
        expect.objectContaining({ endState: 'delivered_writer' }),
      )
    } finally {
      await t.close()
    }
  })

  it('joins a duplicate for the same manager only, refuses another manager and an owner-less process, and bills once', async () => {
    const t = await installed()
    const writer = blockWriter(t)
    try {
      const start = { ...t.typed, preparation: 'automatic' } as const
      const first: DraftEvent[] = [],
        second: DraftEvent[] = []
      const a = openDraftPreviewChannel(through(t.actor), start, (e) => first.push(e))
      await writer.started
      const join = { ...start, kind: 'join', nonce: randomUUID() } as const
      const other = { ...t.actor, userId: asUser(randomUUID()) }
      expect(await frames(await streamed(other, join))).toEqual([
        { status: 'control', state: 'unavailable', nonce: join.nonce, generation: 1 },
      ])
      expect(auth.policy).toHaveBeenCalledWith({
        actor: other,
        action: 'reply.manage',
        propertyId: start.propertyId,
      })
      auth.process.sessions = createDraftSessionService(t.options)
      expect(await frames(await streamed(t.actor, join))).toEqual([
        { status: 'control', state: 'unavailable', nonce: join.nonce, generation: 1 },
      ])
      auth.process.sessions = t.api
      const b = openDraftPreviewChannel(through(t.actor), join, (e) => second.push(e))
      await vi.waitFor(() => expect(second[0]).toMatchObject({ state: 'attached' }))
      for (let i = 0; i < 2; i++)
        expect(await ordinary(t.actor, control(start, 'promote'))).toMatchObject({
          status: 'control',
          state: 'promoted',
        })
      writer.release()
      await Promise.all([a.done, b.done])
      const [one] = previews(first),
        [two] = previews(second)
      expect(one).toMatchObject({ status: 'writer_preview', scenario: 'money' })
      expect(two).toEqual(one)
      expect(terminals(first)).toHaveLength(1)
      expect(terminals(second)).toHaveLength(1)
      expect(t.sent).toHaveLength(2)
      expect(await t.rows()).toHaveLength(2)
      expect(t.measure).toHaveBeenCalledOnce()
      expect(t.outcome).toHaveBeenCalledOnce()
      expect(t.outcome).toHaveBeenCalledWith(
        expect.objectContaining({ joined: true, endState: 'delivered_writer' }),
      )
    } finally {
      writer.release()
      await t.close()
    }
  })

  it('treats a dropped connection as a disconnect, lets the next generation reattach and ignores a stale detach', async () => {
    const t = await installed()
    const writer = blockWriter(t)
    try {
      const dropped = await streamed(t.actor, t.typed)
      await writer.started
      await dropped.body?.cancel()
      const again = { ...t.typed, kind: 'reattach', generation: 2 } as const
      const reattached = await streamed(t.actor, again)
      expect(await ordinary(t.actor, control(t.typed, 'detach', 1))).toEqual({
        status: 'control',
        state: 'unavailable',
        nonce: t.typed.nonce,
        generation: 1,
      })
      writer.release()
      const events = await frames(reattached)
      expect(events[0]).toEqual({
        status: 'control',
        state: 'attached',
        nonce: t.typed.nonce,
        generation: 2,
      })
      expect(terminals(events)).toEqual([
        expect.objectContaining({ status: 'writer_preview', scenario: 'money' }),
      ])
      expect(t.sent).toHaveLength(2)
      expect(t.outcome).toHaveBeenCalledOnce()
      expect(t.outcome).toHaveBeenCalledWith(
        expect.objectContaining({ endState: 'delivered_writer' }),
      )
    } finally {
      writer.release()
      await t.close()
    }
  })

  it.each([
    ['before the writer starts', 1, 1],
    ['after the writer starts', 2, 2],
  ] as const)(
    'cancels one then both recipients %s without a late preview or a second settlement',
    async (_when, stage, sends) => {
      const t = await installed()
      const writer = blockWriter(t, stage, true)
      try {
        const first: DraftEvent[] = [],
          second: DraftEvent[] = []
        const a = openDraftPreviewChannel(through(t.actor), t.typed, (e) => first.push(e))
        await writer.started
        const join = { ...t.typed, kind: 'join', nonce: randomUUID() } as const
        const b = openDraftPreviewChannel(through(t.actor), join, (e) => second.push(e))
        await vi.waitFor(() => expect(second[0]).toMatchObject({ state: 'attached' }))
        await a.cancel()
        expect(await ordinary(t.actor, control(t.typed, 'detach'))).toMatchObject({
          state: 'detached',
        })
        expect(
          await ordinary(t.actor, { ...control(t.typed, 'promote'), nonce: join.nonce }),
        ).toMatchObject({ state: 'promoted' })
        await b.cancel()
        writer.release()
        await Promise.all([a.done, b.done])
        await vi.waitFor(() => expect(t.outcome).toHaveBeenCalledOnce())
        expect(t.outcome).toHaveBeenCalledWith(
          expect.objectContaining({ endState: 'cancelled' }),
        )
        expect(previews([...first, ...second])).toHaveLength(0)
        expect(t.sent).toHaveLength(sends)
        const rows = await t.rows()
        expect(rows).toHaveLength(sends)
        expect(rows.every((row) => row.draftSettlement !== null)).toBe(true)
      } finally {
        writer.release()
        await t.close()
      }
    },
  )
})
