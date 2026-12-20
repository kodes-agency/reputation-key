import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import { REVIEW_TOPICS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import { GuestVoiceTeamSummaryButton } from './guest-voice-team-summary-button'
import { guestVoiceTeamSummary, type TeamSummaryInput } from './guest-voice-team-summary'

const period = (assessed: number, pending: number, unavailable: number) => ({
  startLocalDate: '2026-10-01',
  endLocalDate: '2026-10-30',
  liveReviewCount: assessed + pending + unavailable + 4,
  textReviewCount: assessed + pending + unavailable,
  starOnlyCount: 4,
  breakdown: {
    status: 'known' as const,
    analysedTextReviewCount: assessed,
    pendingTextReviewCount: pending,
    unavailableTextReviewCount: unavailable,
  },
})
const everyTopic = REVIEW_TOPICS_V3.map((topic) => ({
  topic,
  praiseReviews: topic === 'staff_service' ? 5 : 0,
  complaintReviews: topic === 'cleanliness' ? 3 : 0,
}))

/** One of twelve comments assessed, eleven unavailable: no praise, no all-clear. */
const ONE_OF_TWELVE: TeamSummaryInput = {
  coverage: { selected: period(1, 0, 11) },
  guestsLove: [],
  fixFirst: [],
  everyTopic,
  seriousConcerns: { groupCount: 0, reviewCount: 0 },
}
/** The same dates after more comments were assessed. */
const LATER: TeamSummaryInput = {
  ...ONE_OF_TWELVE,
  coverage: { selected: period(9, 3, 0) },
  guestsLove: [{ topic: 'staff_service' }],
  fixFirst: [{ topic: 'cleanliness' }],
  seriousConcerns: { groupCount: 1, reviewCount: 1 },
}

const meta = {
  title: 'Property/GuestVoice2/Team summary',
  component: GuestVoiceTeamSummaryButton,
  args: { read: ONE_OF_TWELVE },
  parameters: { theme: 'light' },
} satisfies Meta<typeof GuestVoiceTeamSummaryButton>
export default meta
type Story = StoryObj<typeof meta>

const manualNote = (canvas: ReturnType<typeof within>) =>
  canvas.getByRole('textbox', {
    name: 'Team summary for manual copy',
  }) as HTMLTextAreaElement

export const CopiedWithoutPraise: Story = {
  args: { copy: fn(async () => true) },
  play: async ({ args, canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Copy team summary' }))
    expect(canvas.getByRole('status')).toHaveTextContent('Team summary copied.')
    expect(args.copy).toHaveBeenCalledWith(guestVoiceTeamSummary(ONE_OF_TWELVE))
    const copied = (args.copy as ReturnType<typeof fn>).mock.calls[0]?.[0] as string
    expect(copied).toContain('1 of 12 comments assessed · 0 pending · 11 unavailable')
    expect(copied).toContain('4 star-only ratings without comments')
    expect(copied).not.toContain('What guests praised')
    expect(copied).not.toMatch(/Serious reports: none in this period/u)
  },
}

export const CopyFailure: Story = {
  args: { copy: fn(async () => false) },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Copy team summary' }))
    const note = manualNote(canvas)
    expect(note).toHaveFocus()
    expect(note.selectionStart).toBe(0)
    expect(note.selectionEnd).toBe(note.value.length)
    expect(note.value).toBe(guestVoiceTeamSummary(ONE_OF_TWELVE))
    expect(canvas.getByRole('status')).toHaveTextContent('Couldn’t copy')
  },
}

export const ClipboardRejected: Story = {
  args: { copy: fn(async () => Promise.reject(new Error('NotAllowedError'))) },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Copy team summary' }))
    expect(manualNote(canvas).value).toBe(guestVoiceTeamSummary(ONE_OF_TWELVE))
    expect(canvas.getByRole('status')).toHaveTextContent('Couldn’t copy')
  },
}

/** A refresh replaces the result: the earlier "Copied" or fallback must not describe the new one. */
function ChangingResult({
  copy,
}: Readonly<{ copy: (text: string) => Promise<boolean> }>) {
  const [read, setRead] = useState(ONE_OF_TWELVE)
  return (
    <div className="flex flex-col items-start gap-4">
      <GuestVoiceTeamSummaryButton read={read} copy={copy} />
      <Button type="button" variant="outline" onClick={() => setRead(LATER)}>
        Load the newer result
      </Button>
    </div>
  )
}

export const ChangedResultClearsCopied: Story = {
  render: (args) => <ChangingResult copy={args.copy ?? (async () => true)} />,
  args: { copy: fn(async () => true) },
  play: async ({ args, canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Copy team summary' }))
    expect(canvas.getByRole('button', { name: 'Copied' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Load the newer result' }))
    expect(canvas.queryByRole('button', { name: 'Copied' })).toBeNull()
    expect(canvas.getByRole('status')).not.toHaveTextContent('copied')
    await userEvent.click(canvas.getByRole('button', { name: 'Copy team summary' }))
    expect(args.copy).toHaveBeenLastCalledWith(guestVoiceTeamSummary(LATER))
  },
}

export const ChangedResultRefreshesFallback: Story = {
  render: (args) => <ChangingResult copy={args.copy ?? (async () => false)} />,
  args: { copy: fn(async () => false) },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Copy team summary' }))
    expect(manualNote(canvas).value).toBe(guestVoiceTeamSummary(ONE_OF_TWELVE))
    await userEvent.click(canvas.getByRole('button', { name: 'Load the newer result' }))
    // The old note is gone rather than left describing an earlier result.
    expect(
      canvas.queryByRole('textbox', { name: 'Team summary for manual copy' }),
    ).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Copy team summary' }))
    expect(manualNote(canvas).value).toBe(guestVoiceTeamSummary(LATER))
    expect(manualNote(canvas).value).toContain('9 of 12 comments assessed · 3 pending')
  },
}
