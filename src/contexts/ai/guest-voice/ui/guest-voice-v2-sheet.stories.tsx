// The detail sheet of the check-in page: its badge, linked reports and footer button.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import type { GuestVoiceDetailTarget, GuestVoiceDrawer } from '../contracts'
import { GuestVoiceProvider } from './guest-voice-context'
import { checkInDetail } from './guest-voice-fixtures-check-in'
import { PROPERTY_ID, fixtureId } from './guest-voice-fixtures-build'
import { GuestVoiceIssueDrawer } from './guest-voice-issue-drawer'
import { topicLabel } from './guest-voice-words'

const ROOM: GuestVoiceDetailTarget = {
  kind: 'issue',
  issueId: fixtureId('a', 1),
  sense: 'complaint',
}

function roomIssue() {
  const read = checkInDetail(ROOM)
  if (read.status !== 'ready' || read.drawer.kind !== 'issue')
    throw new Error('Fixture needs the room issue')
  return { ...read, drawer: read.drawer }
}

function SheetStory({ drawer }: Readonly<{ drawer: GuestVoiceDrawer }>) {
  const read = roomIssue()
  return (
    <GuestVoiceProvider
      value={{
        propertyId: PROPERTY_ID,
        window: '365d',
        startLocalDate: drawer.coverage.selected.startLocalDate,
        endLocalDate: drawer.coverage.selected.endLocalDate,
        inboxSearchPermitted: true,
        onOpenDetail: () => undefined,
      }}
    >
      <GuestVoiceIssueDrawer
        target={ROOM}
        read={{ ...read, drawer }}
        onClose={() => undefined}
      />
    </GuestVoiceProvider>
  )
}

const meta = {
  title: 'Property/GuestVoice2/Check-in sheet',
  component: SheetStory,
  decorators: [AuthedRouterDecorator],
  parameters: { theme: 'light', viewport: { defaultViewport: 'mobileStaff' } },
} satisfies Meta<typeof SheetStory>
export default meta
type Story = StoryObj<typeof meta>

const dialog = async () => within(await within(document.body).findByRole('dialog'))

/** A title that is the topic's own name is not badged with it again. */
export const TitledLikeItsTopic: Story = {
  args: {
    drawer: {
      ...roomIssue().drawer,
      title: { text: topicLabel(roomIssue().drawer.topic), source: 'automatic' },
    },
  },
  play: async () => {
    const sheet = await dialog()
    const label = topicLabel(roomIssue().drawer.topic)
    // The title and the "Part of" link below; no badge.
    expect(sheet.getAllByText(label)).toHaveLength(2)
  },
}

const HEALTH = {
  key: 'linked-health',
  issueId: fixtureId('a', 1),
  topic: 'cleanliness',
  title: 'Reported health concern',
  issueName: { text: 'Bathroom', source: 'manager' },
  urgentReason: 'health',
  reviewCount: 1,
  lastReportedLocalDate: '2026-09-12',
} as const

/** Report rows keep their text off the border, and the footer button spans the sheet. */
export const LinkedReportAndFooter: Story = {
  args: { drawer: { ...roomIssue().drawer, linkedConcerns: [HEALTH] } },
  play: async () => {
    const sheet = await dialog()
    const report = sheet.getByRole('button', { name: /Reported health concern/u })
    expect(parseFloat(getComputedStyle(report).paddingLeft)).toBeGreaterThanOrEqual(12)

    const footer = document.querySelector<HTMLElement>('[data-slot="sheet-footer"]')
    if (!footer) throw new Error('The sheet has a footer')
    const search = within(footer).getByRole('link', { name: 'Search the Inbox' })
    const { paddingLeft, paddingRight } = getComputedStyle(footer)
    expect(search.getBoundingClientRect().width).toBeCloseTo(
      footer.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight),
      0,
    )
    expect(
      within(footer).getByText(/^A broader search, not only the \d+ reviews? counted/u),
    ).toBeVisible()
    expect(within(footer).getByRole('button', { name: 'Not right?' })).toBeVisible()
  },
}
