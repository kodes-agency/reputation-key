// Dashboard → Google. The report's lifecycle states live beside the section;
// these stories prove the page owns one period and one comparison, holds the
// whole report inside its 320 and 390 px layouts, and has no second range.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import type {
  getPropertyGooglePerformance,
  getPropertyGoogleSearchWords,
  renewPropertyGooglePerformanceLease,
} from '#/contexts/integration/server/google-performance'
import { googlePerformanceReportFixture } from './google-performance-report-fixtures'
import { searchWordsReportFixture } from './google-search-words-fixtures'
import type { GooglePerformanceSelection } from './google-performance-period-words'
import { PropertyGooglePage } from './property-google-page'

const property = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Harborline Suites',
  timezone: 'America/New_York',
  lifecycleState: 'active' as const,
}

const renewLease = (async () => ({
  ok: true as const,
  lease: googlePerformanceReportFixture().authorizationLease,
})) as unknown as typeof renewPropertyGooglePerformanceLease

const readyPerformanceFns = {
  getPerformance: (async (input: {
    data: Parameters<typeof googlePerformanceReportFixture>[0] & {
      period: never
    }
  }) => ({
    status: 'ready' as const,
    data: {
      ...googlePerformanceReportFixture(input.data as never),
      contentExpiresAt: '2030-08-12T12:35:00.000Z',
    },
  })) as unknown as typeof getPropertyGooglePerformance,
  renewLease,
}

const searchWordsFns = {
  getSearchWords: (async () => ({
    status: 'ready' as const,
    data: searchWordsReportFixture(),
  })) as unknown as typeof getPropertyGoogleSearchWords,
  renewLease,
}

const unavailablePerformanceFns = {
  getPerformance: (async () => ({
    status: 'unavailable',
    reason: 'disconnected',
    action: 'open_integrations',
  })) as unknown as typeof getPropertyGooglePerformance,
  renewLease,
}

function Page(props: Partial<React.ComponentProps<typeof PropertyGooglePage>>) {
  const [selection, setSelection] = useState<GooglePerformanceSelection>({
    period: '28d',
    compare: 'previous',
  })
  return (
    <PropertyGooglePage
      property={property}
      propertyId={property.id}
      period={selection.period}
      compare={selection.compare}
      onSelectionChange={setSelection}
      performanceFns={readyPerformanceFns}
      searchWordsFns={searchWordsFns}
      {...props}
    />
  )
}

const meta: Meta<typeof Page> = {
  title: 'Property/PropertyGooglePage',
  component: Page,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  decorators: [AuthedRouterDecorator],
}
export default meta
type Story = StoryObj<typeof Page>

export const Default: Story = {
  play: async ({ canvas }) => {
    expect(
      canvas.getByRole('heading', { name: 'Google profile', level: 1 }),
    ).toBeVisible()
    expect(canvas.getAllByRole('button', { name: /^Time range/ })).toHaveLength(1)
    expect(canvas.queryByText(/provides up to/)).toBeNull()
    await expect(
      canvas.findByText('Is your profile being seen more?'),
    ).resolves.toBeVisible()
    await expect(canvas.findByText('What did they search for?')).resolves.toBeVisible()
  },
}

export const UnavailableWithCta: Story = {
  args: { performanceFns: unavailablePerformanceFns },
  play: async ({ canvas }) => {
    await expect(
      canvas.findByRole('link', { name: 'Open integrations' }),
    ).resolves.toBeVisible()
  },
}

export const AccountNeedsReconnection: Story = {
  args: {
    performanceFns: {
      getPerformance: (async () => ({
        status: 'unavailable',
        reason: 'reauthentication_required',
        action: 'reauthenticate',
      })) as unknown as typeof getPropertyGooglePerformance,
      renewLease,
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.findByText(/Reconnect Google to restore access/),
    ).resolves.toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Open integrations' })).toHaveAttribute(
      'href',
      '/settings/integrations',
    )
    await expect(
      canvas.getByRole('link', { name: 'Connection settings' }),
    ).toHaveAttribute('href', `/properties/${property.id}/settings/google`)
  },
}

export const SuspendedProperty: Story = {
  args: { property: { ...property, lifecycleState: 'suspended' } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/paused while this property is suspended/i),
    ).toBeVisible()
    await expect(canvas.queryAllByRole('button', { name: /^Time range/ })).toHaveLength(0)
    await userEvent.click(canvas.getByRole('tab', { name: 'Profile details' }))
    await expect(canvas.getByText(property.timezone)).toBeVisible()
  },
}

export const Compact320: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvas }) => {
    await expect(
      canvas.findByText('Is your profile being seen more?'),
    ).resolves.toBeVisible()
  },
}

export const Compact390: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvas }) => {
    await expect(
      canvas.findByText('Is your profile being seen more?'),
    ).resolves.toBeVisible()
  },
}
export const ListingDetails: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('tab', { name: 'Profile details' }))
    expect(canvas.getByRole('link', { name: 'Connection settings' })).toHaveAttribute(
      'href',
      expect.stringContaining('/settings/google'),
    )
    expect(canvas.getByText('Time zone')).toBeVisible()
    expect(canvas.getByRole('heading', { name: 'Worth checking' })).toBeVisible()
    await userEvent.click(canvas.getByRole('tab', { name: 'Performance' }))
    expect(await canvas.findByText('What did they search for?')).toBeVisible()
  },
}
