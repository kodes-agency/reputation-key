import { test, expect } from '../../helpers/error-detection'
import { signIn } from '../../helpers/auth'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import { dbQuery, e2eRunId } from '../../helpers/fixture-db'
import { seedReviewInboxItemWithCycle } from '../../helpers/fixture-inbox-seeds'
import { seedProperty, seedReview } from '../../helpers/fixture-seeds'
import { waitForHydration } from '../../helpers/interaction'
import { expectPhoneLayout } from '../../helpers/phone-layout'
import { requireE2eSeedState } from '../../helpers/seed-state'

const seed = requireE2eSeedState()
const prefix = `e2e-legacy-reply-${e2eRunId}-`
const { organizationId } = seed

async function unlistedProperty() {
  const name = `Lighthouse Inn ${e2eRunId}`
  const { propertyId } = await seedProperty({
    organizationId,
    name,
    slug: prefix + 'inn',
  })
  await dbQuery(
    `UPDATE properties SET default_reply_language = 'en-Latn'
       WHERE organization_id = $1 AND id = $2`,
    [organizationId, propertyId],
  )
  return { propertyId, name }
}

let voiceFixture: { scope: string[]; createdAccountRow: boolean } | null = null

test.afterEach(async () => {
  // Playwright gives teardown a separate timeout, even after an interrupted save.
  if (voiceFixture) {
    const { scope, createdAccountRow } = voiceFixture
    await dbQuery(
      'DELETE FROM property_reply_voices WHERE organization_id = $1 AND property_id = $2',
      scope,
    )
    if (createdAccountRow)
      await dbQuery(
        'DELETE FROM organization_reply_voices WHERE organization_id = $1 AND updated_by = $2 AND version = 7',
        [organizationId, seed.managerUserId],
      )
    voiceFixture = null
  }
  await cleanupE2eData({ organizationId, prefix })
})

test('an unlisted property saves a signer directly and keeps the account defaults', async ({
  page,
}) => {
  const { propertyId } = await unlistedProperty()
  const scope = [organizationId, propertyId]
  const inserted = await dbQuery(
    `INSERT INTO organization_reply_voices (organization_id, version, updated_by)
     VALUES ($1, 7, $2) ON CONFLICT DO NOTHING RETURNING version`,
    [organizationId, seed.managerUserId],
  )
  voiceFixture = { scope, createdAccountRow: inserted.length > 0 }
  await dbQuery(
    `INSERT INTO property_reply_voices (organization_id, property_id, version, updated_by)
       VALUES ($1, $2, 3, $3)`,
    [...scope, seed.managerUserId],
  )
  const voice = () =>
    dbQuery<{
      account: number
      property: number
      signer: string | null
      title: string | null
    }>(
      `SELECT a.version AS account, p.version AS property, p.signer_name AS signer,
              p.signer_title AS title
       FROM property_reply_voices p JOIN organization_reply_voices a USING (organization_id)
       WHERE p.organization_id = $1 AND p.property_id = $2`,
      scope,
    )
  const [before] = await voice()
  expect(before?.property).toBe(3)

  await signIn(page)
  await page.goto(`/properties/${propertyId}/settings/replies`)
  await waitForHydration(page)
  await expect(page.getByRole('heading', { name: 'Reply voice' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Replies by situation' })).toHaveCount(0)
  await expect(page.getByText('Advanced: templates', { exact: true })).toBeVisible()
  const signer = page.getByRole('textbox', { name: /^Who signs 1–3-star replies/u })
  const title = page.getByRole('textbox', { name: /^Signer title/u })
  await signer.fill('Duty manager')
  await title.fill('General Manager')
  await expectPhoneLayout(page)
  await page.getByRole('button', { name: 'Save reply voice' }).click()
  await expect.poll(voice).toEqual([
    {
      account: before?.account,
      property: 4,
      signer: 'Duty manager',
      title: 'General Manager',
    },
  ])
  await page.reload()
  await expect(signer).toHaveValue('Duty manager')
  await expect(title).toHaveValue('General Manager')
})

test('a legacy draft with no language goes to approval with its original text and tag', async ({
  page,
}) => {
  const { propertyId } = await unlistedProperty()
  const { reviewId } = await seedReview({
    organizationId,
    propertyId,
    externalId: prefix + 'untagged',
    rating: 5,
    text: 'It was so quiet in the evening.',
  })
  const { inboxItemId } = await seedReviewInboxItemWithCycle({
    organizationId,
    propertyId,
    reviewId,
  })
  const text = 'We are glad you enjoyed a quiet evening.'
  await dbQuery(
    `INSERT INTO replies (review_id,organization_id,text,status,source,created_by)
       VALUES ($1,$2,$3,'draft','internal',$4)`,
    [reviewId, organizationId, text, seed.managerUserId],
  )
  await signIn(page)
  await page.goto(`/inbox?itemId=${inboxItemId}`)
  await waitForHydration(page)
  await expect(page.getByRole('textbox', { name: 'Public reply' })).toHaveValue(text)
  await page.getByRole('button', { name: 'Send for approval' }).click()
  await expect
    .poll(() =>
      dbQuery(
        `SELECT status, text, reply_language_tag AS tag, state_revision::int AS revision FROM replies
       WHERE organization_id = $1 AND review_id = $2 AND source = 'internal'`,
        [organizationId, reviewId],
      ),
    )
    .toEqual([{ status: 'pending_approval', text, tag: null, revision: 2 }])
})

test('changing the legacy template menu language leaves the saved draft as written', async ({
  page,
}) => {
  const { propertyId } = await unlistedProperty()
  const { reviewId } = await seedReview({
    organizationId,
    propertyId,
    externalId: prefix + 'language',
    rating: 2,
    languageCode: 'es',
    text: 'La habitación no estaba lista y nos hicieron esperar más de una hora.',
  })
  const { inboxItemId } = await seedReviewInboxItemWithCycle({
    organizationId,
    propertyId,
    reviewId,
  })
  const saved = () =>
    dbQuery(
      `SELECT text, reply_language_tag AS tag, state_revision::int AS revision FROM replies
      WHERE organization_id = $1 AND review_id = $2 AND source = 'internal'`,
      [organizationId, reviewId],
    )
  await signIn(page)
  await page.goto(`/inbox?itemId=${inboxItemId}`)
  await waitForHydration(page)
  const editor = page.getByRole('textbox', { name: 'Public reply' })
  const text = 'We are sorry to hear about your wait for the room.'
  await editor.fill(text)
  const baseline = [{ text, tag: 'en-Latn', revision: 1 }]
  await expect.poll(saved).toEqual(baseline)
  await page.getByRole('button', { name: 'More actions for this reply' }).click()
  await page
    .getByRole('group', { name: 'Templates in', exact: true })
    .getByRole('menuitem', { name: 'Spanish · review language' })
    .click()
  await expect(page.getByRole('group', { name: 'Templates in Spanish' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(editor).toHaveValue(text)
  await expect(page.getByRole('button', { name: 'Send for approval' })).toBeEnabled()
  expect(await saved()).toEqual(baseline)
})

for (const [rating, text, template] of [
  [2, 'The service fell short of what I booked.', 'The main service'],
  [3, null, null],
] as const) {
  test(`Inbox directly loads a framed ${text ? 'manually selected' : 'recommended'} template for an unlisted property`, async ({
    page,
  }) => {
    const { propertyId, name } = await unlistedProperty()
    const { reviewId } = await seedReview({
      organizationId,
      propertyId,
      rating,
      text,
      externalId: prefix + rating,
      reviewerName: 'Alex Parker',
    })
    const { inboxItemId } = await seedReviewInboxItemWithCycle({
      organizationId,
      propertyId,
      reviewId,
    })
    const replies = () =>
      dbQuery<{ text: string; status: string; state_revision: number }>(
        `SELECT text, status, state_revision::int FROM replies
         WHERE organization_id = $1 AND review_id = $2 AND source = 'internal'`,
        [organizationId, reviewId],
      )

    await signIn(page)
    await page.goto(`/inbox?itemId=${inboxItemId}`)
    await waitForHydration(page)
    if (template) {
      await page.getByRole('button', { name: 'More actions for this reply' }).click()
      await page.getByRole('menuitem', { name: new RegExp(`^${template}`) }).click()
    } else {
      await page.getByRole('button', { name: 'Template', exact: true }).click()
    }
    const editor = page.getByRole('textbox', { name: 'Public reply' })
    await expect(editor).toHaveValue(/^Hello Alex,/)
    const loaded = await editor.inputValue()
    expect(loaded).toContain(`${name} Management`)
    if (!text) {
      const [, body] = /^Hello Alex,\n\n([^\n]+)\n\n/u.exec(loaded) ?? []
      expect([
        'Thank you for your rating.',
        'We appreciate you taking a moment to rate us.',
        'We appreciate the three-star rating. It tells us there is room to do better.',
      ]).toContain(body)
    }
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect
      .poll(replies)
      .toEqual([{ text: loaded, status: 'draft', state_revision: 1 }])
    await page.reload()
    await expect(editor).toHaveValue(loaded)
    expect(
      await dbQuery('SELECT id FROM ai_operations WHERE review_id = $1', [reviewId]),
    ).toEqual([])
  })
}

test('account settings explain local voice choices and this property can follow the defaults again', async ({
  page,
}) => {
  const { propertyId, name } = await unlistedProperty()
  const scope = [organizationId, propertyId]
  voiceFixture = { scope, createdAccountRow: false }
  await dbQuery(
    "INSERT INTO property_reply_voices (organization_id,property_id,version,updated_by,overridden_fields,use_first_name,signer_name) VALUES ($1,$2,3,$3,ARRAY['useFirstName','signerName'],false,'Local manager')",
    [...scope, seed.managerUserId],
  )
  await signIn(page)
  await page.goto('/settings/reply-voice')
  await waitForHydration(page)
  await page.getByRole('button', { name: /Review properties/u }).click()
  const local = page.getByRole('link', { name, exact: true })
  await expect(local.locator('..')).toContainText('First-name greeting')
  await expect(page.getByText('Local manager')).toHaveCount(0)
  await expectPhoneLayout(page)
  await page.getByRole('switch', { name: /Greet by first name/u }).click()
  await page.getByRole('button', { name: 'Check changes' }).click()
  const confirmation = page.getByRole('alertdialog')
  await expect(confirmation).toContainText('Save for all properties?')
  await expect(confirmation).toContainText(name)
  await expect(confirmation).toContainText('Greet by first name')
  await confirmation.getByRole('button', { name: 'Back to editing' }).click()
  await local.click()
  await expect(confirmation).toContainText('Leave without saving?')
  await confirmation.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page.getByRole('button', { name: 'Check changes' })).toBeEnabled()
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await local.click()
  await expect(
    page.getByRole('heading', { name: 'Reply voice', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Use account defaults' }).click()
  await confirmation.getByRole('button', { name: 'Use account defaults' }).click()
  await expect
    .poll(() =>
      dbQuery(
        'SELECT overridden_fields,signer_name,version FROM property_reply_voices WHERE organization_id=$1 AND property_id=$2',
        scope,
      ),
    )
    .toEqual([
      { overridden_fields: ['signerName'], signer_name: 'Local manager', version: 4 },
    ])
  await page.getByRole('link', { name: 'All properties', exact: true }).click()
  await page.getByRole('button', { name: /Review properties/u }).click()
  await expect(local.locator('..')).toContainText('Follows all defaults')
  await page.getByRole('link', { name: 'This property', exact: true }).click()
  await expect(
    page.getByRole('textbox', { name: /^Who signs 1–3-star replies/u }),
  ).toHaveValue('Local manager')
})
