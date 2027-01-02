// fallow-ignore-file code-duplication
// The batch "Review & publish" on the Property look page (board 9's button):
// "Avela Resort" has five live portals and one draft. The reader answers per
// portal, and the publish action records what it is asked, so the plays prove
// who is offered a tick, what is sent, and what each outcome reads.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { expect, fn, mocked, userEvent, waitFor, within } from 'storybook/test'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { PageGutterDecorator } from '../../../../../.storybook/PageGutterDecorator'
import { previewReader } from '#/components/features/portal/portal-preview/__fixtures__/portal-preview-fixtures'
import {
  allPublished,
  avelaPending,
  AVELA_MEDIA,
  AVELA_PORTALS,
  AVELA_PROFILE,
  blockedReview,
  editedReview,
  manyLivePortals,
  neverAnswered,
  nothingNewReview,
  publishingPortals,
  readyReview,
  reviewingPortals,
  savingHero,
  savingLocales,
  savingLogo,
  savingLook,
} from './property-look-page-fixtures'
import {
  AVELA_MIXED_PORTALS,
  ownLookReview,
  TWO_PORTALS_ONE_OWN_PHOTO,
} from './property-look-mixed-fixtures'
import { PropertyLookPage, type PropertyLookPageProps } from './property-look-page'

const WAIT = { timeout: 5000 }

const meta = {
  title: 'Portal/PropertyLook/BatchPublish',
  component: PropertyLookPage,
  parameters: { layout: 'fullscreen' },
  decorators: [PageGutterDecorator, AuthedRouterDecorator],
  args: {
    propertyId: 'prop-1',
    propertyName: 'Avela Resort',
    profile: AVELA_PROFILE,
    canEdit: true,
    canPublish: true,
    rows: AVELA_PORTALS,
    getPortalPreview: previewReader(),
    getPortalReview: reviewingPortals({
      'p-olive': nothingNewReview('p-olive'),
      'p-spa': blockedReview('p-spa'),
    }),
    publishPortals: publishingPortals(),
    saveLook: savingLook(),
    saveLocales: savingLocales(),
    saveHero: savingHero(),
    saveLogo: savingLogo(),
    media: AVELA_MEDIA,
    photoDescriptions: {},
  },
} satisfies Meta<typeof PropertyLookPage>

export default meta
type Story = StoryObj<typeof meta>

const body = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body)

async function openReview(canvasElement: HTMLElement, count = 5) {
  await userEvent.click(
    within(canvasElement).getByRole('button', { name: /^Review & publish/ }),
  )
  const dialog = await body(canvasElement).findByRole('dialog', {
    name: `Review & publish ${count === 1 ? '1 portal' : `${count} portals`}`,
  })
  // The dialog fades in over 200 ms from opacity 0, which `toBeVisible` reads as
  // hidden, and the reviews answer in a few ms: wait the fade out (as Patterns/
  // Dialog does) or the first visibility check races it where Tailwind is compiled.
  await waitFor(() => expect(dialog).toBeVisible(), WAIT)
  // The reviews are read when it opens; the list replaces "Checking".
  await within(dialog).findByRole('list', { name: 'Live portals' }, WAIT)
  return dialog
}

/** Where the page does not know what is waiting, the button names no number. */
export const ButtonCountsTheLivePortals: Story = {
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole('button', { name: 'Review & publish' }),
    ).toBeEnabled()
  },
}

/** A publish here also clears the counts, as the page's refetch does. */
function PublishingClearsTheCount(props: PropertyLookPageProps) {
  const [rows, setRows] = useState(props.rows)
  const publishPortals = Object.assign(
    async (input: Parameters<PropertyLookPageProps['publishPortals']>[0]) => {
      const outcomes = await props.publishPortals(input)
      setRows(avelaPending({}))
      return outcomes
    },
    { isPending: false, error: null, isSuccess: false, data: null },
  ) as unknown as PropertyLookPageProps['publishPortals']
  return <PropertyLookPage {...props} rows={rows} publishPortals={publishPortals} />
}

/** One of five has something waiting: the button and the review hold that one only. */
export const OnlyPortalsWithChangesWaiting: Story = {
  args: { rows: avelaPending({ 'p-reception': 2 }) },
  render: (args) => <PublishingClearsTheCount {...args} />,
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole('button', { name: 'Review & publish 1 portal' }),
    ).toBeEnabled()
    const dialog = await openReview(canvasElement, 1)
    await expect(within(dialog).getAllByRole('checkbox')).toHaveLength(1)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Publish 1 portal' }),
    )
    await expect(await within(dialog).findByRole('status', {}, WAIT)).toHaveTextContent(
      '1 published',
    )
    // Nothing is left to publish, so the button goes; what happened stays on screen.
    await waitFor(() =>
      expect(
        within(canvasElement).queryByRole('button', {
          name: /Review & publish/,
          hidden: true,
        }),
      ).toBeNull(),
    )
    await expect(dialog).toBeVisible()
  },
}

const ROWS_KEY = ['rows-of-the-story']

/** The rows come from a query that every saved look edit reads again, as on the route. */
function RowsReadAgainAfterASave({
  readAgain,
  ...props
}: PropertyLookPageProps &
  Readonly<{ readAgain: () => Promise<PropertyLookPageProps['rows']> }>) {
  const client = useQueryClient()
  const { data: rows, isRefetchError } = useSuspenseQuery({
    queryKey: ROWS_KEY,
    queryFn: readAgain,
    initialData: props.rows,
  })
  const saveLook = useActionMutation(props.saveLook, {
    onSuccess: () => client.invalidateQueries({ queryKey: ROWS_KEY }),
  })
  return (
    <PropertyLookPage
      {...props}
      rows={rows}
      rowsOutdated={isRefetchError}
      saveLook={saveLook}
    />
  )
}

/** One of five waits until the click saves the last edit, which then waits on all five. */
export const ReviewHoldsWhatTheClickSaved: Story = {
  args: { rows: avelaPending({ 'p-reception': 2 }), getPortalReview: reviewingPortals() },
  render: (args) => (
    <RowsReadAgainAfterASave
      {...args}
      readAgain={async () =>
        avelaPending(Object.fromEntries(args.rows.map((row) => [row.portalId, 2])))
      }
    />
  ),
  play: async ({ canvasElement, args }) => {
    await userEvent.type(
      within(canvasElement).getByLabelText('Short name at the top'),
      'X',
    )
    const dialog = await openReview(canvasElement, 5)
    await expect(args.saveLook).toHaveBeenCalledTimes(1)
    await expect(within(dialog).getAllByRole('checkbox')).toHaveLength(5)
  },
}

/** The edit was saved but the rows could not be read again: no live portal is left out. */
export const ReviewHoldsEveryPortalWhenTheCountsAreLost: Story = {
  args: { rows: avelaPending({ 'p-reception': 2 }), getPortalReview: reviewingPortals() },
  render: (args) => (
    <RowsReadAgainAfterASave
      {...args}
      readAgain={() => Promise.reject(new Error('offline'))}
    />
  ),
  play: async ({ canvasElement }) => {
    await userEvent.type(
      within(canvasElement).getByLabelText('Short name at the top'),
      'X',
    )
    await openReview(canvasElement, 5)
    // The counts on the page are older than the save, so it stops naming a number.
    await expect(
      within(canvasElement).getByRole('button', {
        name: 'Review & publish',
        hidden: true,
      }),
    ).toBeVisible()
  },
}

/**
 * Without the right to publish, or with nothing live, there is no button to
 * refuse, and a line too long for the bar leaves no empty space under it.
 */
export const NoButtonWithoutTheRightToPublish: Story = {
  args: {
    canPublish: false,
    rows: TWO_PORTALS_ONE_OWN_PHOTO.map((row) =>
      row.portalId === 'p-spa'
        ? { ...row, name: `Spa, thermal pools ${'and garden terrace '.repeat(6)}` }
        : row,
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('button', { name: /Review & publish/ })).toBeNull()
    const line = canvas.getByText(/2 live portals use this look/).closest('p')
    const bar = line?.parentElement
    if (!line || !bar) throw new Error('the status bar is missing')
    const text = line.getBoundingClientRect()
    const box = bar.getBoundingClientRect()
    await expect(box.bottom - text.bottom).toBeCloseTo(text.top - box.top, 0)
  },
}

export const NoButtonWithNoLivePortal: Story = {
  args: { rows: AVELA_PORTALS.filter((row) => row.publicationState === 'draft') },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole('button', { name: /Review & publish/ }),
    ).toBeNull()
  },
}

export const WaitsForTheSaveToSettle: Story = {
  args: { saveLook: savingLook(), getPortalReview: reviewingPortals() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.type(canvas.getByLabelText('Short name at the top'), 'X')
    await openReview(canvasElement)
    await expect(args.saveLook).toHaveBeenCalledTimes(1)
    await expect(args.getPortalReview).toHaveBeenCalledTimes(5)
    expect(mocked(args.saveLook).mock.invocationCallOrder[0]).toBeLessThan(
      mocked(args.getPortalReview).mock.invocationCallOrder[0]!,
    )
  },
}

/** Each live portal says what it would do: ready ones are ticked, the others say why not. */
export const ReviewListsEachLivePortal: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openReview(canvasElement)
    const list = within(within(dialog).getByRole('list', { name: 'Live portals' }))
    await expect(
      within(dialog).getByText(
        '3 to publish · 1 with nothing new · 1 cannot be published',
      ),
    ).toBeVisible()
    await expect(list.getByRole('checkbox', { name: /Reception/ })).toBeChecked()
    await expect(list.getByRole('checkbox', { name: /Pool & Terrace/ })).toBeChecked()
    await expect(list.getAllByRole('checkbox')).toHaveLength(3)
    await expect(list.getByText('Nothing new to publish')).toBeVisible()
    await expect(
      list.getByText(
        'Cannot be published · No one is responsible for this portal; Български · 1 text missing',
      ),
    ).toBeVisible()
    await expect(
      list.getByRole('link', { name: /Open Spa & thermal pools/ }),
    ).toHaveAttribute('href', '/properties/prop-1/portals/p-spa/review')
    await expect(
      within(dialog).getByRole('button', { name: 'Publish 3 portals' }),
    ).toBeEnabled()
    // A draft is not live, so it is not on the list.
    await expect(list.queryByText('Pool bar')).toBeNull()
  },
}

/**
 * Publishing the look includes other publishable draft changes. A row says
 * whether it carries anything besides the look, links to the changes behind it,
 * and a portal that does carry other edits is not ticked until the manager says so.
 */
export const RowsSayWhatThePublishCarries: Story = {
  args: {
    getPortalReview: reviewingPortals({
      'p-pool': editedReview('p-pool', 2),
      'p-olive': nothingNewReview('p-olive'),
      'p-spa': blockedReview('p-spa'),
    }),
  },
  play: async ({ canvasElement, args }) => {
    const dialog = await openReview(canvasElement)
    const list = within(within(dialog).getByRole('list', { name: 'Live portals' }))
    await expect(
      within(dialog).getByText(/Only portals with look changes alone start selected/),
    ).toBeVisible()
    // Reception and Guest rooms: nothing but the look.
    await expect(
      list.getAllByText('Publishes as version 4 · the look only'),
    ).toHaveLength(2)
    // The portal with other edits waits for a tick, and says why.
    const pool = list.getByRole('checkbox', { name: /Pool & Terrace/ })
    await expect(pool).not.toBeChecked()
    await expect(
      list.getByText(
        'Left out · also has 2 other draft edits · selecting it publishes them too',
      ),
    ).toBeVisible()
    await expect(
      within(dialog).getByText(
        '2 to publish · 1 with other draft edits, not selected · 1 with nothing new · 1 cannot be published',
      ),
    ).toBeVisible()
    await expect(
      within(dialog).getByRole('button', { name: 'Publish 2 portals' }),
    ).toBeEnabled()

    // Ticking it is the manager accepting those edits: the row now says what goes live.
    await userEvent.click(pool)
    await expect(
      list.getByText('Publishes as version 4 · also publishes 2 other draft edits'),
    ).toBeVisible()
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Publish 3 portals' }),
    )
    await waitFor(() =>
      expect(args.publishPortals).toHaveBeenCalledWith({
        data: {
          portals: [
            { portalId: 'p-reception', reviewedDigest: 'reviewed-digest' },
            { portalId: 'p-pool', reviewedDigest: 'reviewed-digest' },
            { portalId: 'p-rooms', reviewedDigest: 'reviewed-digest' },
          ],
        },
      }),
    )
  },
}

/**
 * A mixed property: the portals that have the edited part of their own have
 * nothing new from the look, and a portal whose own photo was edited carries that
 * edit as another draft edit, so it waits for a tick like any portal with more
 * than the look in its draft.
 */
export const OwnersAndFollowersInOneReview: Story = {
  args: {
    rows: AVELA_MIXED_PORTALS,

    getPortalReview: reviewingPortals({
      'p-spa': ownLookReview('p-spa'),
      'p-olive': nothingNewReview('p-olive'),
    }),
  },
  play: async ({ canvasElement, args }) => {
    // A portal with a full look of its own is not in this review.
    const dialog = await openReview(canvasElement, 5)
    const list = within(within(dialog).getByRole('list', { name: 'Live portals' }))
    await expect(list.getAllByText('Nothing new to publish')).toHaveLength(1)
    await expect(
      list.getAllByText('Publishes as version 4 · the look only'),
    ).toHaveLength(3)
    const spa = list.getByRole('checkbox', { name: /Spa & thermal pools/ })
    await expect(spa).not.toBeChecked()
    await expect(
      list.getByText(
        'Left out · also has 1 other draft edit · selecting it publishes them too',
      ),
    ).toBeVisible()
    await expect(
      within(dialog).getByText(
        '3 to publish · 1 with other draft edits, not selected · 1 with nothing new',
      ),
    ).toBeVisible()

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Publish 3 portals' }),
    )
    await waitFor(() =>
      expect(args.publishPortals).toHaveBeenCalledWith({
        data: {
          portals: [
            { portalId: 'p-reception', reviewedDigest: 'reviewed-digest' },
            { portalId: 'p-pool', reviewedDigest: 'reviewed-digest' },
            { portalId: 'p-rooms', reviewedDigest: 'reviewed-digest' },
          ],
        },
      }),
    )
  },
}

const earlierPage = readyReview('p-pool')

export const EarlierPageDesign: Story = {
  args: {
    rows: AVELA_PORTALS.slice(0, 2),
    getPortalReview: reviewingPortals({
      'p-pool': {
        ...earlierPage,
        changes: [{ type: 'earlier_design' }, ...earlierPage.changes],
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = within(await openReview(canvasElement, 2))
    const pool = dialog.getByRole('checkbox', { name: /Pool & Terrace/ })
    await expect(pool).not.toBeChecked()
    await expect(pool).toHaveAccessibleName(
      /Left out.*moves customers to the new page design/,
    )
    await expect(dialog.getByRole('button', { name: 'Publish 1 portal' })).toBeEnabled()
    await userEvent.click(pool)
    await expect(pool).toBeChecked()
    await expect(pool).toHaveAccessibleName(
      /Publishes as version 4.*moves customers to the new page design/,
    )
    await expect(pool).not.toHaveAccessibleName(/the look only/)
    await expect(dialog.getByRole('button', { name: 'Publish 2 portals' })).toBeEnabled()
  },
}

const poolReview = editedReview('p-pool', 1)

export const OmittedGuestLink: Story = {
  args: {
    rows: AVELA_PORTALS.slice(0, 2),
    getPortalReview: reviewingPortals({
      'p-pool': {
        ...poolReview,
        changes: poolReview.changes.map((change) =>
          change.type === 'edit' && change.subject.area === 'link'
            ? { ...change, omitted: true as const }
            : change,
        ),
        checks: [
          {
            code: 'omitted_links',
            status: 'warning',
            locale: null,
            keys: [],
            omittedLabels: ['Pool menu'],
          },
          ...poolReview.checks,
        ],
        checkCounts: { ...poolReview.checkCounts, warning: 1 },
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = within(await openReview(canvasElement, 2))
    const pool = dialog.getByRole('checkbox', { name: /Pool & Terrace/ })
    await expect(pool).not.toBeChecked()
    await expect(pool).toHaveAccessibleName(/1 customer link will be left out.*Pool menu/)
    await expect(pool).toHaveAccessibleName(
      /Change the address in Customer links, then publish/,
    )
    await expect(dialog.queryByText(/after approval/i)).toBeNull()
    await userEvent.click(pool)
    await expect(pool).toBeChecked()
    await expect(pool).toHaveAccessibleName(
      /Publishes as version 4.*1 customer link will be left out.*Pool menu/,
    )
    await expect(pool).not.toHaveAccessibleName(/other draft edit|the look only/)
    await expect(dialog.getByText('2 to publish')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Publish 2 portals' })).toBeEnabled()
  },
}

/** Every ready row links to that portal's Review page, in a new tab so the dialog stays. */
export const ReadyRowsLinkToTheirChanges: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openReview(canvasElement)
    const list = within(within(dialog).getByRole('list', { name: 'Live portals' }))
    const link = list.getByRole('link', { name: 'See the changes waiting on Reception' })
    await expect(link).toHaveAttribute(
      'href',
      '/properties/prop-1/portals/p-reception/review',
    )
    await expect(link).toHaveAttribute('target', '_blank')
    // A portal with nothing to publish has no changes to see.
    expect(
      list.queryByRole('link', { name: /See the changes waiting on Olive/ }),
    ).toBeNull()
    await expect(within(dialog).getByText(/edits beyond the look/)).toBeVisible()
  },
}

/** What is ticked is what is sent: a portal left out is not published, and nothing else is. */
export const PublishesTheTickedPortals: Story = {
  play: async ({ canvasElement, args }) => {
    const dialog = await openReview(canvasElement)
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: /Pool & Terrace/ }),
    )
    await expect(within(dialog).getByText(/Left out/)).toBeVisible()
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Publish 2 portals' }),
    )
    await expect(await within(dialog).findByRole('status', {}, WAIT)).toHaveTextContent(
      '2 published',
    )
    await expect(args.publishPortals).toHaveBeenCalledTimes(1)
    await expect(args.publishPortals).toHaveBeenCalledWith({
      data: {
        portals: [
          { portalId: 'p-reception', reviewedDigest: 'reviewed-digest' },
          { portalId: 'p-rooms', reviewedDigest: 'reviewed-digest' },
        ],
      },
    })
    const outcomes = within(within(dialog).getByRole('list', { name: /What happened/ }))
    await expect(outcomes.getAllByText('Published as version 4')).toHaveLength(2)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(body(canvasElement).queryByRole('dialog')).toBeNull())
  },
}

/** One portal that cannot be published does not hold the others back, and can be tried again. */
const POOL_FAILS_AT_FIRST = publishingPortals((ids) =>
  ids.length === 1
    ? allPublished(ids)
    : allPublished(ids).map((outcome) =>
        outcome.portalId === 'p-pool'
          ? {
              portalId: 'p-pool',
              outcome: 'failed' as const,
              code: 'publication_not_ready' as never,
              message: 'No verified Google review address',
            }
          : outcome,
      ),
)

export const AFailedPortalDoesNotStopTheRest: Story = {
  args: { publishPortals: POOL_FAILS_AT_FIRST },
  play: async ({ canvasElement, args }) => {
    const dialog = await openReview(canvasElement)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Publish 3 portals' }),
    )
    await expect(await within(dialog).findByRole('status', {}, WAIT)).toHaveTextContent(
      '2 published · 1 not published',
    )
    await expect(
      within(dialog).getByText('Not published · No verified Google review address'),
    ).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Recheck portals' }))
    const retry = await within(dialog).findByRole(
      'button',
      { name: 'Publish 1 portal' },
      WAIT,
    )
    await expect(args.publishPortals).toHaveBeenCalledTimes(1)
    await userEvent.click(retry)
    await waitFor(() => expect(args.publishPortals).toHaveBeenCalledTimes(2), WAIT)
    // Only the portal that failed is sent again.
    await expect(args.publishPortals).toHaveBeenLastCalledWith({
      data: { portals: [{ portalId: 'p-pool', reviewedDigest: 'reviewed-digest' }] },
    })
    // Its new answer replaces the old one: three published, the retried portal listed once.
    await waitFor(
      () => expect(within(dialog).getByRole('status')).toHaveTextContent('3 published'),
      WAIT,
    )
    const outcomes = within(within(dialog).getByRole('list', { name: /What happened/ }))
    await expect(outcomes.getAllByRole('listitem')).toHaveLength(3)
    await expect(outcomes.getAllByText('Published as version 4')).toHaveLength(3)
    await expect(outcomes.queryByText(/Not published/)).toBeNull()
    await expect(within(dialog).queryByRole('button', { name: /again/ })).toBeNull()
  },
}

/** While a retry runs, what the first run showed stays, with the retried portal marked in progress. */
export const ARetryKeepsTheOutcomesOnScreen: Story = {
  args: {
    publishPortals: publishingPortals((ids) =>
      ids.length === 1
        ? neverAnswered(ids)
        : allPublished(ids).map((outcome) =>
            outcome.portalId === 'p-pool'
              ? {
                  portalId: 'p-pool',
                  outcome: 'failed' as const,
                  code: 'publication_not_ready' as never,
                  message: 'Wait a moment',
                }
              : outcome,
          ),
    ),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openReview(canvasElement)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Publish 3 portals' }),
    )
    await within(dialog).findByRole('button', { name: 'Recheck portals' }, WAIT)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Recheck portals' }))
    const retry = await within(dialog).findByRole(
      'button',
      { name: 'Publish 1 portal' },
      WAIT,
    )
    await userEvent.click(retry)
    const outcomes = within(
      await within(dialog).findByRole('list', { name: /What happened/ }, WAIT),
    )
    await expect(await outcomes.findByText('Trying again…')).toBeVisible()
    // The two that went live are still listed; the review list does not come back.
    await expect(outcomes.getAllByText('Published as version 4')).toHaveLength(2)
    await expect(within(dialog).queryByRole('list', { name: 'Live portals' })).toBeNull()
    await expect(within(dialog).getByRole('button', { name: 'Done' })).toBeDisabled()
  },
}

/** The ticks are what was sent: while a request is in flight they cannot be changed. */
export const TheTicksLockWhilePublishing: Story = {
  args: { publishPortals: publishingPortals(neverAnswered) },
  play: async ({ canvasElement }) => {
    const dialog = await openReview(canvasElement)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Publish 3 portals' }),
    )
    await expect(
      await within(dialog).findByRole('button', { name: 'Publishing…' }),
    ).toBeDisabled()
    for (const tick of within(dialog).getAllByRole('checkbox')) {
      await expect(tick).toBeDisabled()
    }
  },
}

/**
 * A request refused as a whole says so in the server's words. It does not say
 * the portals in it were left alone: the server publishes them one by one.
 */
export const ARefusedRequestSaysWhy: Story = {
  args: {
    publishPortals: publishingPortals(
      new ServerFunctionError(
        'PortalError',
        'Portals are switched off here',
        'forbidden',
        403,
      ),
    ),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openReview(canvasElement)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Publish 3 portals' }),
    )
    const alert = await within(dialog).findByRole('alert', {}, WAIT)
    await expect(alert).toHaveTextContent(
      'Publishing stopped: Portals are switched off here.',
    )
    await expect(alert).toHaveTextContent('Recheck them before publishing again')
    await expect(alert).not.toHaveTextContent(/not touched/i)
    await expect(
      within(dialog).getByRole('button', { name: 'Recheck portals' }),
    ).toBeVisible()
  },
}

/** A fault that says nothing about which portals went live (a 500, a dropped answer) claims none was untouched. */
export const AServerFaultDoesNotClaimNothingWasPublished: Story = {
  args: {
    publishPortals: publishingPortals(
      new ServerFunctionError('InternalError', 'boom', 'internal_error', 500),
    ),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openReview(canvasElement)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Publish 3 portals' }),
    )
    const alert = await within(dialog).findByRole('alert', {}, WAIT)
    await expect(alert).toHaveTextContent(
      'Publishing stopped: Something went wrong. Try again.',
    )
    await expect(alert).not.toHaveTextContent(/not touched/i)
    const outcomes = within(within(dialog).getByRole('list', { name: /What happened/ }))
    await expect(
      outcomes.getAllByText(
        'Not confirmed · recheck this portal before publishing again',
      ),
    ).toHaveLength(3)
    await expect(outcomes.queryByText(/Not tried/)).toBeNull()
  },
}

/** A long list scrolls inside the dialog, so "Publish" stays on a phone screen (measured in the metrics). */
export const FiftyLivePortals: Story = {
  args: { rows: manyLivePortals(50) },
  play: async ({ canvasElement }) => {
    const dialog = await openReview(canvasElement, 50)
    await expect(within(dialog).getAllByRole('checkbox')).toHaveLength(50)
    await expect(
      within(dialog).getByRole('button', { name: 'Publish 50 portals' }),
    ).toBeEnabled()
  },
}

/** A review that cannot be read leaves that portal out and the others ready. */
export const AnUnreadablePortalIsLeftOut: Story = {
  args: {
    getPortalReview: reviewingPortals({
      'p-pool': new Error('offline'),
      'p-olive': nothingNewReview('p-olive'),
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openReview(canvasElement)
    await expect(within(dialog).getByText('Could not be checked')).toBeVisible()
    await expect(
      within(dialog).getByRole('button', { name: 'Publish 3 portals' }),
    ).toBeEnabled()
  },
}

/** When nothing is waiting anywhere, the primary action says so and cannot be pressed. */
export const NothingToPublish: Story = {
  args: {
    getPortalReview: reviewingPortals(
      Object.fromEntries(
        AVELA_PORTALS.map((row) => [row.portalId, nothingNewReview(row.portalId)]),
      ),
    ),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openReview(canvasElement)
    await expect(
      within(dialog).getByRole('button', { name: 'Nothing to publish' }),
    ).toBeDisabled()
    await expect(within(dialog).getByText('5 with nothing new')).toBeVisible()
  },
}

/** A portal the viewer cannot publish is told so, not offered a tick. */
export const ANotAllowedPortalHasNoTick: Story = {
  args: {
    getPortalReview: reviewingPortals({
      'p-pool': { ...readyReview('p-pool'), canPublish: false },
      'p-olive': nothingNewReview('p-olive'),
      'p-spa': nothingNewReview('p-spa'),
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openReview(canvasElement)
    await expect(within(dialog).getByText('You cannot publish this portal')).toBeVisible()
    await expect(within(dialog).getAllByRole('checkbox')).toHaveLength(2)
  },
}

export const RecheckAfterLostReply: Story = {
  args: {
    rows: AVELA_PORTALS.slice(0, 2),
    getPortalReview: fn(async ({ data }: { data: { portalId: string } }) =>
      readyReview(data.portalId),
    ),
    publishPortals: publishingPortals(() => Promise.reject(new Error('Lost reply'))),
  },
  play: async ({ canvasElement, args }) => {
    const dialog = await openReview(canvasElement, 2)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Publish 2 portals' }),
    )
    const recheck = await within(dialog).findByRole(
      'button',
      { name: 'Recheck portals' },
      WAIT,
    )
    const reader = mocked(args.getPortalReview)
    reader.mockImplementation(async ({ data }) =>
      data.portalId === 'p-reception'
        ? nothingNewReview(data.portalId)
        : { ...readyReview(data.portalId), reviewDigest: 'new-draft' },
    )
    await userEvent.click(recheck)
    await expect(
      await within(dialog).findByText('Nothing new to publish', {}, WAIT),
    ).toBeVisible()
    await expect(within(dialog).getByRole('checkbox', { name: /Pool/ })).not.toBeChecked()
    await expect(
      within(dialog).getByRole('button', { name: 'Nothing to publish' }),
    ).toBeDisabled()
    await expect(args.publishPortals).toHaveBeenCalledTimes(1)
  },
}
