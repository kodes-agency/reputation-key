import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setup, type Case } from './draft-delivery.test-fixtures'
import { publicationFixture } from './reviewed-publication.test-fixtures'
import { replyFromRow } from './reply-mapper.server'
import type { Reply } from '../domain/review-types'

const words = 'Thank you for taking the time to let us know.'

function present(row: Reply | null) {
  if (!row) throw Error('Missing reply acknowledgement')
  return row
}

describe.sequential('a reviewed publication cycle whose property stops admitting it before the claim', () => {
  let f: Case
  let p: Awaited<ReturnType<typeof publicationFixture>>
  beforeEach(async () => {
    f = await setup()
    p = await publicationFixture(f.db, f.ctx, f.property, f.review, f)
  })
  afterEach(async () => {
    await f?.rollBack()
  })

  async function approved() {
    await f.perform(f.manual(words))
    const draft = replyFromRow((await f.read())!)
    const uuid = f.base.replyInputVersion
    return present(await p.approve(present(await p.submit(draft, uuid)), uuid))
  }
  async function causes() {
    const { rows } = await f.db.execute<{ cause: string }>(sql`
      SELECT payload->>'cause' AS cause FROM outbox_events
      WHERE organization_id = ${f.org}
        AND event_type = 'review.reply.publication_cancelled'`)
    return rows.map((row) => row.cause)
  }

  it('claims the unchanged cycle while the property stays active', async () => {
    expect(await p.claim(await approved())).toMatchObject({
      publicationState: 'sending',
    })
    expect(await causes()).toEqual([])
  })

  it.each(['suspended', 'archived'])(
    'ends a %s property cycle as a policy stop, not a guest change, and keeps the words',
    async (state) => {
      const reply = await approved()
      await f.db.execute(
        sql`UPDATE properties SET lifecycle_state = ${state} WHERE id = ${f.property}`,
      )
      expect(await p.claim(reply)).toBeNull()
      expect(await p.attempts()).toHaveLength(0)
      expect(await f.read()).toMatchObject({
        status: 'draft',
        text: words,
        publicationState: 'cancelled',
      })
      // unclaimable-publication.server.ts and the archive suite name this a
      // policy stop. The guest input is unchanged, so `source_changed` would
      // tell the manager "Review changed" about a review nobody edited.
      expect(await causes()).toEqual(['policy'])
    },
  )
})
