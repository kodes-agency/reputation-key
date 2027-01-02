import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { MERCHANT_AI_NOTICE_ANNOUNCEMENTS } from '#/shared/merchant-ai-notice/merchant-ai-notice-announcements'
import { withRole } from '../../../../../.storybook/AuthedRouterDecorator'
import { OrganizationAiOverviewPage } from './organization-ai-overview-page'

const meta = {
  title: 'Settings/OrganizationAiOverviewPage',
  component: OrganizationAiOverviewPage,
  decorators: [withRole('AccountAdmin')],
  parameters: { layout: 'padded' },
} satisfies Meta<typeof OrganizationAiOverviewPage>

export default meta
type Story = StoryObj<typeof meta>

const HARBORLINE = '10000000-0000-4000-8000-000000000101'
const PINE = '10000000-0000-4000-8000-000000000102'
const CAFE = '10000000-0000-4000-8000-000000000103'

export const MixedOrganization: Story = {
  args: {
    overview: {
      properties: [
        {
          propertyId: HARBORLINE,
          propertyName: 'Harborline Suites',
          state: 'enabled',
          capabilities: ['review_analysis', 'reply_drafting'],
          noticeVersion: 'merchant-ai-notice-2026-09-09.v1',
          reconsentRequired: true,
          decisionDeferredAt: null,
          googleBindingActive: true,
        },
        {
          propertyId: PINE,
          propertyName: 'Pine Lodge',
          state: 'disabled',
          capabilities: [],
          noticeVersion: null,
          reconsentRequired: false,
          decisionDeferredAt: '2026-09-15T08:00:00.000Z',
          googleBindingActive: true,
        },
        {
          propertyId: CAFE,
          propertyName: 'Harbor Café',
          state: 'disabled',
          capabilities: [],
          noticeVersion: null,
          reconsentRequired: false,
          decisionDeferredAt: null,
          googleBindingActive: false,
        },
      ],
    },
    spend: {
      monthStartEpochMillis: Date.parse('2026-09-01T00:00:00.000Z'),
      settledMicros: 3_420_000,
      reservedMicros: 60_000,
      capMicros: 50_000_000,
    },
    progressByProperty: new Map([
      [
        HARBORLINE,
        {
          status: 'analysing' as const,
          queued: 40,
          inProgress: 2,
          analysed: 54,
          notAnalysable: 0,
          verifiedThroughEpochMillis: null,
        },
      ],
    ]),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('0 of 3')).toBeVisible()
    expect(canvas.getByText('$3.42')).toBeVisible()
    expect(canvas.getByText('Paused — needs attention')).toBeVisible()
    expect(canvas.getByText('Not now')).toBeVisible()
    expect(canvas.getByText('Google not linked')).toBeVisible()
    expect(canvas.queryByText('54 analyzed · 42 to go')).not.toBeInTheDocument()
    expect(canvas.getByRole('link', { name: /pine lodge/i })).toHaveAttribute(
      'href',
      `/properties/${PINE}/settings/ai`,
    )
    // The properties first, what they cost after them.
    const lastRow = canvas.getAllByRole('listitem').at(-1)!
    expect(
      lastRow.compareDocumentPosition(canvas.getByText('Monthly spend')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  },
}

export const SpendUnavailable: Story = {
  args: {
    ...MixedOrganization.args,
    spend: undefined,
    spendFailure: { onRetry: fn(), retrying: false },
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByText('Checking spend…')).toBeNull()
    expect(
      canvas.getByText('Monthly spend couldn’t be loaded.').closest('[aria-busy="true"]'),
    ).toBeNull()
    expect(canvas.getByText('Monthly spend couldn’t be loaded.')).toBeVisible()
    expect(canvas.getByRole('link', { name: /pine lodge/i })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    expect(args.spendFailure?.onRetry).toHaveBeenCalledOnce()
  },
}

export const NoProperties: Story = {
  args: {
    overview: { properties: [] },
    spend: undefined,
    progressByProperty: new Map(),
  },
  play: async ({ canvasElement }) => {
    expect(
      within(canvasElement).getByText('No properties to manage AI for'),
    ).toBeVisible()
  },
}

// The update that ended a feature, at a property whose recorded consent still names
// that feature: the page says the notice was updated, and only the notice says how.
const RETIREMENT_NOTICE = 'merchant-ai-notice-2026-11-06.v2'

export const AutomaticallyUpdated: Story = {
  args: {
    ...MixedOrganization.args,
    overview: {
      properties: [
        {
          ...MixedOrganization.args!.overview.properties[0]!,
          capabilities: ['review_analysis', 'reply_drafting', 'property_trends'],
          reconsentRequired: false,
        },
      ],
      latestUpdate: {
        ...MERCHANT_AI_NOTICE_ANNOUNCEMENTS[RETIREMENT_NOTICE]!,
        noticeVersion: RETIREMENT_NOTICE,
        noticeDigest: 'a'.repeat(64),
        renewedAt: '2026-11-06T09:00:00Z',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/^AI notice updated on /)).toBeVisible()
    await expect(canvas.getByText('Review analysis · Reply drafts')).toBeVisible()
    await expect(canvasElement).not.toHaveTextContent(/property trends|retired/i)

    await userEvent.click(canvas.getByRole('button', { name: 'What changed' }))
    const page = within(canvasElement.ownerDocument.body)
    await expect(
      await page.findByRole('dialog', { name: 'Property Trends retired' }),
    ).toBeVisible()
  },
}

export const PausedAndOff: Story = {
  args: {
    ...MixedOrganization.args,
    overview: {
      properties: [
        {
          ...MixedOrganization.args!.overview.properties[0]!,
          pauseReason: 'google_unbound',
          googleBindingActive: false,
        },
        {
          ...MixedOrganization.args!.overview.properties[0]!,
          propertyId: PINE,
          propertyName: 'Pine Lodge',
          pauseReason: 'no_account_admin',
        },
        {
          ...MixedOrganization.args!.overview.properties[0]!,
          propertyId: CAFE,
          propertyName: 'Harbor Café',
          state: 'revoked',
          capabilities: [],
          reconsentRequired: false,
        },
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('0 of 3')).toBeVisible()
    await expect(canvas.queryByText('Not decided')).not.toBeInTheDocument()
  },
}

/** The only feature this consent names no longer exists: the row has no feature to list. */
export const OnlyAnEndedFeature: Story = {
  args: {
    ...MixedOrganization.args,
    overview: {
      properties: [
        {
          ...MixedOrganization.args!.overview.properties[0]!,
          capabilities: ['property_trends'],
          reconsentRequired: false,
        },
      ],
    },
  },
  play: ({ canvasElement }) => {
    const row = within(canvasElement).getByRole('link', { name: /harborline suites/i })
    expect(within(row).getByText('On')).toBeVisible()
    expect([...row.querySelectorAll('span:empty')]).toEqual([])
  },
}
