// Submit, Confirm & Publish and Try publishing again after the reviewed-
// publication cutover, called as signed-in members through the real server
// functions: request validation, tenant resolution, execution policy and the
// ReviewError mapping are production's. The reviewed commands behind them are
// installed for the test only (reviewed-reply-functions.test-fixtures.ts) over
// one held transaction that rolls back; production keeps the engine off and
// reply-publication-functions.integration.test.ts keeps the v2 boundary.
//
// Every body carries what the manager's screen holds: the reply pair of an
// explicit read or of their own acknowledged command, and the guest input UUID
// shown with the review. Nothing here fetches a newer pair or UUID for a
// command. A refusal leaves the reply, publish jobs, authorized cycles,
// claimed attempts, outbox facts and measurements exactly as they were.

import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setupServerFunctionHarness } from '#/shared/testing/server-function-harness'
import type { TestMember } from '#/shared/testing/server-function-harness'
import type { ReviewId } from '#/shared/domain/ids'

vi.mock(
  '@tanstack/react-start',
  async () => (await import('#/shared/testing/compiled-server-fns')).startServerBuild,
)

import { deleteReplyFn, draftReplyFn, retryPublishFn } from './reply'
import { approveReplyFn, submitReplyFn } from './reply-draft'
import {
  acknowledged,
  reviewedBody,
  reviewedReplyFunctions,
  type ReviewedReplyFunctions,
  type Screen,
} from './reviewed-reply-functions.test-fixtures'

const harness = setupServerFunctionHarness()

const APOLOGY = 'We are sorry the room was cold. Thank you for telling us.'
const CHANGED = {
  name: 'ReviewError',
  code: 'invalid_transition',
  status: 400,
  message: 'Reply status changed concurrently',
} as const
const ACCESS_CHANGED = {
  name: 'ReviewError',
  code: 'forbidden',
  status: 403,
  message: 'Your access to this reply changed.',
} as const

let t: ReviewedReplyFunctions | undefined
const held = () => {
  if (!t) throw Error('No reviewed reply fixture')
  return t
}
async function start(options?: Parameters<typeof reviewedReplyFunctions>[1]) {
  t = await reviewedReplyFunctions(harness, options)
  return t
}
afterEach(async () => {
  await t?.rollBack()
  t = undefined
})

type Body = Record<string, unknown>
type Command = 'submit' | 'approve' | 'retry'
const FUNCTIONS = {
  submit: submitReplyFn,
  approve: approveReplyFn,
  retry: retryPublishFn,
} as const

/** Sends `body` to a reviewed command as `member`. Bodies are deliberately
 * loose here: malformed ones must reach the real validator. */
function send(member: TestMember, command: Command, body: Body) {
  const fn = FUNCTIONS[command] as unknown as (input: { data: Body }) => Promise<unknown>
  return harness.callAs(member, () => fn({ data: body }))
}

function pairOf(ack: unknown) {
  expect(ack).toMatchObject({ id: expect.any(String), stateRevision: expect.any(Number) })
  return ack as Readonly<{ id: string; stateRevision: number; status: string }>
}

/** The manager saves manual text from their screen; the acknowledgement moves it. */
async function save(
  member: TestMember,
  screen: Screen,
  text = APOLOGY,
  review: ReviewId = held().review,
) {
  const f = held()
  const ack = await harness.callAs(member, () =>
    draftReplyFn({ data: f.manualSave(screen, text, review) }),
  )
  expect(ack).toMatchObject({ status: 'saved' })
  return acknowledged(screen, pairOf((ack as { reply: unknown }).reply))
}

async function command(member: TestMember, name: Command, screen: Screen) {
  const reply = pairOf(await send(member, name, reviewedBody(held().review, screen)))
  return { screen: acknowledged(screen, reply), reply }
}

/** A draft, a pending reply and a failed one, each with the screen that saw it. */
async function draft(member = held().admin) {
  return save(member, await held().look())
}
async function pending(member = held().admin) {
  return (await command(member, 'submit', await draft(member))).screen
}
async function failed() {
  const f = held()
  await command(f.admin, 'approve', await pending())
  const sending = await f.worker.claim(await f.current())
  if (!sending) throw Error('The worker could not claim the confirmed reply')
  await f.worker.fail(sending)
  return f.look()
}
const STATE: Record<Command, () => Promise<Screen>> = {
  submit: draft,
  approve: pending,
  retry: failed,
}

describe('reviewed reply server functions after the cutover (PostgreSQL)', () => {
  it('takes saved manual text through Submit, Confirm & Publish and Try publishing again on the exact pair and displayed UUID', async () => {
    const f = await start()
    const shown = await f.look()
    expect(shown.expectedReply).toBeNull()
    const uuid = shown.expectedInputVersion

    const drafted = await save(f.admin, shown)
    expect(drafted.expectedReply).toMatchObject({ stateRevision: 1 })
    const submitted = await command(f.admin, 'submit', drafted)
    expect(submitted.reply).toMatchObject({
      id: drafted.expectedReply!.id,
      status: 'pending_approval',
      stateRevision: 2,
    })
    expect(await f.read()).toMatchObject({ submittedInputVersion: uuid })

    const approved = await command(f.admin, 'approve', submitted.screen)
    expect(approved.reply).toMatchObject({ status: 'approved', publicationCycle: 1 })
    expect(await f.worker.cycles()).toMatchObject([
      { publicationCycle: 1, reviewedInputVersion: uuid, replyStateRevision: 3 },
    ])
    expect(f.jobs()).toMatchObject([{ publicationCycle: 1 }])

    const sending = await f.worker.claim(await f.current())
    await f.worker.fail(sending!)
    const failedScreen = await f.look()
    expect(failedScreen.expectedInputVersion).toBe(uuid)
    const retried = await command(f.admin, 'retry', failedScreen)
    expect(retried.reply).toMatchObject({ status: 'approved', publicationCycle: 2 })
    expect(await f.worker.cycles()).toMatchObject([
      { publicationCycle: 1, reviewedInputVersion: uuid },
      { publicationCycle: 2, reviewedInputVersion: uuid },
    ])
    expect(f.jobs()).toMatchObject([{ publicationCycle: 1 }, { publicationCycle: 2 }])
    expect(await f.worker.attempts()).toHaveLength(1)
  })

  describe.each(['submit', 'approve', 'retry'] as const)('%s', (name) => {
    /** The command's state, a draft on another review and the screen. */
    async function arranged() {
      const f = await start()
      const other = await save(
        f.admin,
        await f.look(f.otherReview),
        APOLOGY,
        f.otherReview,
      )
      const screen = await STATE[name]()
      const valid = reviewedBody(f.review, screen) as Body & {
        expectedReply: { id: string; stateRevision: number }
      }
      return { f, other, screen, valid, before: await f.witness() }
    }

    it.each([
      ['no reply pair', (b: Body) => ({ ...b, expectedReply: undefined })],
      ['no input UUID', (b: Body) => ({ ...b, expectedInputVersion: undefined })],
    ])('refuses a body with %s as stale and changes nothing', async (_case, edit) => {
      const { f, valid, before } = await arranged()
      const body = JSON.parse(JSON.stringify(edit(valid))) as Body
      await expect(send(f.admin, name, body)).rejects.toMatchObject(CHANGED)
      expect(await f.witness()).toEqual(before)
    })

    it.each([
      [
        'a null reply pair',
        'expectedReply',
        (b: Body) => ({ ...b, expectedReply: null }),
      ],
      [
        'a null input UUID',
        'expectedInputVersion',
        (b: Body) => ({ ...b, expectedInputVersion: null }),
      ],
      [
        'a reply id that is not a UUID',
        'expectedReply',
        (b: Body) => ({ ...b, expectedReply: { id: 'reply-7', stateRevision: 1 } }),
      ],
      ...[0, -1, 1.5, '2'].map(
        (revision) =>
          [
            `state revision ${JSON.stringify(revision)}`,
            'expectedReply',
            (b: Body & { expectedReply: object }) => ({
              ...b,
              expectedReply: { ...b.expectedReply, stateRevision: revision },
            }),
          ] as const,
      ),
      [
        'an extra key in the pair',
        'expectedReply',
        (b: Body & { expectedReply: object }) => ({
          ...b,
          expectedReply: { ...b.expectedReply, text: APOLOGY },
        }),
      ],
      [
        'an input UUID that is not a UUID',
        'expectedInputVersion',
        (b: Body) => ({ ...b, expectedInputVersion: 'input-7' }),
      ],
    ] as const)(
      'denies %s at validation and changes nothing',
      async (_case, field, edit) => {
        const { f, valid, before } = await arranged()
        const body = edit(valid as never) as Body
        await expect(send(f.admin, name, body)).rejects.toThrow(new RegExp(field, 'u'))
        expect(await f.witness()).toEqual(before)
      },
    )

    it('refuses the pair of another review’s reply, another review’s input UUID, a later revision and an unknown reply id', async () => {
      const { f, other, valid, before } = await arranged()
      const bodies: readonly Body[] = [
        { ...valid, expectedReply: { ...other.expectedReply } },
        { ...valid, expectedInputVersion: other.expectedInputVersion },
        {
          ...valid,
          expectedReply: {
            ...valid.expectedReply,
            stateRevision: valid.expectedReply.stateRevision + 1,
          },
        },
        { ...valid, expectedReply: { ...valid.expectedReply, id: randomUUID() } },
        { ...valid, expectedInputVersion: randomUUID() },
      ]
      expect(other.expectedInputVersion).not.toBe(valid.expectedInputVersion)
      for (const body of bodies)
        await expect(send(f.admin, name, body)).rejects.toMatchObject(CHANGED)
      expect(await f.witness()).toEqual(before)
    })

    it('does not find the review for a member of another Organization', async () => {
      const { f, valid, before } = await arranged()
      const elsewhere = await harness.seedOrganization()
      const outsider = await harness.seedMember(elsewhere, 'AccountAdmin')
      await expect(send(outsider, name, valid)).rejects.toMatchObject({
        name: 'ReviewError',
        code: 'reply_not_found',
        status: 404,
      })
      expect(await f.witness()).toEqual(before)
    })

    // A Submit naming the new UUID comes from a screen that showed the new
    // guest text; only Confirm & Publish and Retry are bound to an earlier one.
    it('holds the reply pair fixed and refuses a changed guest UUID alone', async () => {
      const { f, screen, before } = await arranged()
      const next = await f.restate({ rating: 1 })
      expect(next).not.toBe(screen.expectedInputVersion)
      const after = await f.witness()
      // The restatement moves the guest input only, never the reply pair.
      expect(after.reply).toMatchObject({
        id: before.reply!.id,
        status: before.reply!.status,
        stateRevision: before.reply!.stateRevision,
      })
      const inputs =
        name === 'submit'
          ? [screen.expectedInputVersion]
          : [screen.expectedInputVersion, next]
      for (const input of inputs)
        await expect(
          send(
            f.admin,
            name,
            reviewedBody(f.review, { ...screen, expectedInputVersion: input }),
          ),
        ).rejects.toMatchObject(CHANGED)
      expect(await f.witness()).toEqual(after)
    })
  })

  describe('rows written before the cutover', () => {
    it('refuses to confirm a legacy pending reply with no reviewed input, with or without references', async () => {
      const f = await start()
      await f.legacyReply('pending_approval')
      const screen = await f.look()
      const before = await f.witness()
      for (const body of [reviewedBody(f.review, screen), { reviewId: f.review }])
        await expect(send(f.admin, 'approve', body)).rejects.toMatchObject(CHANGED)
      expect(await f.witness()).toEqual(before)
      expect(before.cycles).toEqual([])
      expect(before.jobs).toEqual([])
    })

    it('refuses to retry a legacy failed reply that has no reviewed cycle', async () => {
      const f = await start()
      await f.legacyReply('publish_failed')
      const screen = await f.look()
      const before = await f.witness()
      for (const body of [reviewedBody(f.review, screen), { reviewId: f.review }])
        await expect(send(f.admin, 'retry', body)).rejects.toMatchObject(CHANGED)
      expect(await f.witness()).toEqual(before)
    })

    it('refuses the positional save and never lets a malformed versioned save fall back to it', async () => {
      const f = await start()
      const shown = await f.look()
      const before = await f.witness()
      await expect(
        harness.callAs(f.admin, () =>
          draftReplyFn({ data: { reviewId: f.review, text: APOLOGY } }),
        ),
      ).rejects.toMatchObject(CHANGED)
      await expect(
        harness.callAs(f.admin, () =>
          draftReplyFn({
            data: {
              ...f.manualSave(shown, APOLOGY),
              measurementGenerationId: null,
            } as never,
          }),
        ),
      ).rejects.toThrow(/measurementGenerationId/u)
      expect(await f.witness()).toEqual(before)
      expect(before.reply).toBeNull()
    })
  })

  describe('a stale screen', () => {
    const metric = (screen: Screen) => ({
      generationId: null,
      replyId: screen.expectedReply!.id,
      replyRevision: screen.expectedReply!.stateRevision,
      distance: 0.25,
    })

    async function refusedBothWays(screen: Screen) {
      const f = held()
      const before = await f.witness()
      const body = reviewedBody(f.review, screen)
      for (const measured of [body, { ...body, measurement: metric(screen) }])
        await expect(send(f.admin, 'submit', measured)).rejects.toMatchObject(CHANGED)
      expect(await f.witness()).toEqual(before)
    }

    it('refuses A’s acknowledged revision once B replaced it, with measurement off and on, and submits A’s next acknowledged save', async () => {
      const f = await start()
      const a = await save(f.admin, await f.look(), 'Draft from A.')
      const b = await save(f.admin, await f.look(), 'Draft from B.')
      expect(b.expectedReply).toMatchObject({
        id: a.expectedReply!.id,
        stateRevision: a.expectedReply!.stateRevision + 1,
      })
      await refusedBothWays(a)

      const again = await save(f.admin, await f.look(), 'Final draft from A.')
      const submitted = await command(f.admin, 'submit', again)
      expect(submitted.reply).toMatchObject({
        status: 'pending_approval',
        stateRevision: again.expectedReply!.stateRevision + 1,
      })
    })

    it('refuses a draft deleted and recreated at the same revision under a new id', async () => {
      const f = await start()
      const a = await save(f.admin, await f.look(), 'Draft from A.')
      await harness.callAs(f.admin, () =>
        deleteReplyFn({ data: { reviewId: f.review, expectedReply: a.expectedReply } }),
      )
      const b = await save(f.admin, await f.look(), 'Draft from B.')
      expect(b.expectedReply!.stateRevision).toBe(a.expectedReply!.stateRevision)
      expect(b.expectedReply!.id).not.toBe(a.expectedReply!.id)
      await refusedBothWays(a)
    })

    it('refuses Confirm & Publish and Try publishing again from the screen before the last acknowledged command', async () => {
      const f = await start()
      const drafted = await draft()
      const submitted = await command(f.admin, 'submit', drafted)
      const pendingState = await f.witness()
      // The submit acknowledgement moved the pair; the draft screen is stale.
      await expect(
        send(f.admin, 'approve', reviewedBody(f.review, drafted)),
      ).rejects.toMatchObject(CHANGED)
      expect(await f.witness()).toEqual(pendingState)

      const approved = await command(f.admin, 'approve', submitted.screen)
      await f.worker.fail((await f.worker.claim(await f.current()))!)
      const afterFailure = await f.witness()
      for (const stale of [submitted.screen, approved.screen])
        await expect(
          send(f.admin, 'retry', reviewedBody(f.review, stale)),
        ).rejects.toMatchObject(CHANGED)
      expect(await f.witness()).toEqual(afterFailure)
    })
  })

  describe('a manager whose Property grant is revoked after their last read', () => {
    it('refuses their Submit with no effects', async () => {
      const f = await start({ withPropertyManager: true })
      const drafted = await draft(f.manager!)
      await f.revoke(f.manager!)
      const before = await f.witness()
      await expect(
        send(f.manager!, 'submit', reviewedBody(f.review, drafted)),
      ).rejects.toMatchObject(ACCESS_CHANGED)
      expect(await f.witness()).toEqual(before)
    })

    it('refuses their Confirm & Publish with no cycle, job or attempt', async () => {
      const f = await start({ withPropertyManager: true })
      const submitted = await pending(f.manager!)
      await f.revoke(f.manager!)
      const before = await f.witness()
      await expect(
        send(f.manager!, 'approve', reviewedBody(f.review, submitted)),
      ).rejects.toMatchObject(ACCESS_CHANGED)
      expect(await f.witness()).toEqual(before)
      expect(before.cycles).toEqual([])
      expect(before.jobs).toEqual([])
    })
  })
})
