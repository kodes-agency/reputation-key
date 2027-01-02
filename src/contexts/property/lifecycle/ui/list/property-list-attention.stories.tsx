// The attention figure and its qualifiers, stacked on the narrowest phone.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, within } from 'storybook/test'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'
import { expectNoLineStartsWithADot } from '../../../../../../.storybook/expect-dot-lanes'
import { PropertyListPage } from './property-list-page'

const meta: Meta<typeof PropertyListPage> = {
  title: 'Property/PropertyListAttention',
  component: PropertyListPage,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="min-h-screen w-full bg-background p-6 text-foreground">
        <Story />
      </div>
    ),
    withRole('PropertyManager'),
  ],
}
export default meta
type Story = StoryObj<typeof PropertyListPage>

export const ManyQualifiers320: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  args: {
    properties: [
      {
        id: 'prop-ambiance',
        name: 'Hotel Ambiance',
        address: null,
        countryCode: 'BG',
        googleBindingState: 'active',
        lifecycleState: 'active',
      },
    ],
    comparison: new Map([
      [
        'prop-ambiance',
        {
          timezone: 'Europe/Sofia',
          google: {
            shows: 3.9,
            reviewCount: 260,
            asOf: '2026-10-12T08:00:00.000Z',
            current: true,
          },
          ratingGoal: { kind: 'none', offered: false },
          attention: {
            total: 128,
            overdue: 113,
            itemsToTriage: 120,
            escalated: 11,
            goalsBehindPace: 4,
          },
        },
      ],
    ]),
    fleet: 'ready',
    setup: new Map(),
    setupState: 'ready',
    search: {},
    onSearchChange: () => {},
  },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole('link', {
      name: '128 need attention at Hotel Ambiance: 113 overdue, 11 escalated, 4 portal goals below pace',
    })
    const { started } = expectNoLineStartsWithADot(link)
    expect(started).toBeGreaterThan(0)
  },
}
