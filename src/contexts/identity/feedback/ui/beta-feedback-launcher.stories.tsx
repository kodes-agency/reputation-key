import type { Meta, StoryObj } from '@storybook/react'
import { Link } from '@tanstack/react-router'
import { BETA_FEEDBACK_REPORTS_ANCHOR } from '#/contexts/feed/public-api'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import {
  clearRecordedErrors,
  rememberRecordedError,
} from '#/shared/observability/recorded-browser-errors'
import { BETA_FEEDBACK_SCREENSHOT_MAX_BYTES } from '#/shared/beta-feedback/beta-feedback-screenshot'
import { BetaFeedbackLauncher } from './beta-feedback-launcher'
import type {
  ListMyBetaFeedback,
  MyBetaFeedbackItem,
  SubmitBetaFeedback,
} from './beta-feedback-form-context'

const RECORDED_ERROR = 'abcdef0123456789abcdef0123456789'
const SEEN_KEY = 'repkey:beta-feedback:seen-outcomes:v1'
const LAZY_CHUNK_TIMEOUT_MS = 10_000

const successfulSubmission: SubmitBetaFeedback = async () => ({
  reference: '0123456789abcdef0123456789abcdef',
})

const reports: ReadonlyArray<MyBetaFeedbackItem> = [
  {
    reference: '00000000-0000-4000-8000-000000000001',
    feedbackType: 'bug',
    impactCode: 'cannot_complete',
    routeKey: 'properties.property.reviews',
    deliveryState: 'delivered',
    triageState: 'accepted',
    engineeringIssueRef: '472',
    createdAt: new Date('2026-09-15T09:30:00.000Z'),
    updatedAt: new Date('2026-09-16T11:00:00.000Z'),
  },
  {
    reference: '00000000-0000-4000-8000-000000000002',
    feedbackType: 'suggestion',
    impactCode: 'helpful',
    routeKey: 'inbox',
    deliveryState: 'delivered',
    triageState: 'new',
    engineeringIssueRef: null,
    createdAt: new Date('2026-09-17T14:05:00.000Z'),
    updatedAt: new Date('2026-09-17T14:05:00.000Z'),
  },
  {
    reference: '00000000-0000-4000-8000-000000000003',
    feedbackType: 'bug',
    impactCode: 'small_issue',
    routeKey: 'settings.ai',
    deliveryState: 'failed',
    triageState: 'new',
    engineeringIssueRef: null,
    createdAt: new Date('2026-09-12T08:00:00.000Z'),
    updatedAt: new Date('2026-09-12T08:00:00.000Z'),
  },
]

const listFeedback: ListMyBetaFeedback = async () => reports

const feedbackSpy = fn()
const submitFeedback: SubmitBetaFeedback = async (input) => {
  feedbackSpy(input)
  return { reference: 'fedcba9876543210fedcba9876543210' }
}

const meta: Meta<typeof BetaFeedbackLauncher> = {
  title: 'Beta Feedback/Launcher',
  component: BetaFeedbackLauncher,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  // Seen-state lives in this browser and would otherwise leak between stories;
  // it must be cleared before render, because the marker reads it on mount.
  beforeEach: () => {
    window.localStorage.removeItem(SEEN_KEY)
  },
}
export default meta
type Story = StoryObj<typeof BetaFeedbackLauncher>

async function openFeedbackDialog(
  canvasElement: HTMLElement,
  routePath: string,
  recordedError?: string,
) {
  window.history.replaceState({}, '', routePath)
  feedbackSpy.mockClear()
  clearRecordedErrors()
  window.localStorage.removeItem(SEEN_KEY)
  if (recordedError) rememberRecordedError(recordedError)

  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: /report a problem/i }))
  const view = within(within(document.body).getByRole('dialog'))
  // The body is code-split, so it arrives after the dialog frame does. Under a
  // full-suite run the dev server compiles that chunk on first request, which
  // can outlast the default one second; give it room rather than flake.
  await view.findByRole(
    'radiogroup',
    { name: /what would you like to tell us/i },
    { timeout: LAZY_CHUNK_TIMEOUT_MS },
  )
  return view
}

/** Open the reports panel; every reports story starts the same way. */
async function openReportsPanel(canvasElement: HTMLElement) {
  const view = await openFeedbackDialog(canvasElement, '/inbox')
  await userEvent.click(view.getByRole('tab', { name: /your reports/i }))
  return view
}

/** The single argument every submitting story asserts on. */
function submittedData(): Record<string, unknown> {
  const call = feedbackSpy.mock.calls[0]?.[0] as { data: Record<string, unknown> }
  return call.data
}

export const Default: Story = {
  args: { submitFeedback: successfulSubmission, listFeedback },
  play: async ({ canvasElement }) => {
    const trigger = await within(canvasElement).findByRole('button', {
      name: /feedback/i,
    })
    // 44 px tall below md (the touch token, through the Button),
    // and a square of that height where the "Feedback" label is hidden (below
    // sm). Tailwind is not compiled in this runner, so this pins the classes.
    expect(trigger).toHaveClass(
      'max-md:min-h-(--control-touch)',
      'max-sm:w-(--control-touch)',
    )
  },
}

export const PrivacyAndValidation: Story = {
  args: { submitFeedback: successfulSubmission },
  play: async ({ canvasElement }) => {
    const view = await openFeedbackDialog(canvasElement, '/dashboard')

    expect(view.getByText(/only the text you enter/i)).toBeInTheDocument()
    // Without a list seam there is no second panel to switch to.
    expect(view.queryByRole('tab')).toBeNull()
    // No error was recorded, so there is none to offer to attach.
    expect(view.queryByRole('checkbox', { name: /attach it to this report/i })).toBeNull()

    await userEvent.click(view.getByRole('button', { name: /send report/i }))
    expect(await view.findByText(/please describe what happened/i)).toBeInTheDocument()
  },
}

export const SuggestionReceipt: Story = {
  args: { submitFeedback },
  play: async ({ canvasElement }) => {
    const view = await openFeedbackDialog(canvasElement, '/dashboard')

    await userEvent.click(view.getByRole('radio', { name: /i have an idea/i }))
    await userEvent.type(
      view.getByLabelText(/what would make your work easier/i),
      'Keep the inbox filter when I return from a review.',
    )
    // Impact swaps to the suggestion scale with the type.
    await userEvent.click(view.getByRole('radio', { name: /would save me time/i }))
    await userEvent.click(view.getByRole('button', { name: /send report/i }))

    await waitFor(() => expect(feedbackSpy).toHaveBeenCalledTimes(1))
    expect(submittedData()).toMatchObject({
      kind: 'suggestion',
      impact: 'helpful',
      message: 'Keep the inbox filter when I return from a review.',
      clientErrorEventId: null,
    })
    expect(await view.findByText(/thanks — we received it/i)).toBeInTheDocument()
    expect(view.getByText('fedcba9876543210fedcba9876543210')).toBeInTheDocument()
    expect(view.queryByRole('button', { name: 'Track it' })).toBeNull()
  },
}

export const TrackReport: Story = {
  args: {
    submitFeedback: async () => ({ reference: reports[0]!.reference }),
    listFeedback,
  },
  play: async ({ canvasElement }) => {
    const view = await openFeedbackDialog(canvasElement, '/inbox')
    await userEvent.click(view.getByRole('radio', { name: /i have an idea/i }))
    await userEvent.type(
      view.getByLabelText(/what would make your work easier/i),
      'Add a saved filter',
    )
    await userEvent.click(view.getByRole('button', { name: /send report/i }))
    await userEvent.click(await view.findByRole('button', { name: 'Track it' }))
    expect(view.getByRole('tab', { name: 'Your reports' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(await view.findByText(reports[0]!.reference)).toBeVisible()
    await userEvent.click(view.getByRole('tab', { name: 'Report' }))
    expect(await view.findByLabelText(/what happened/i)).toHaveValue('')
  },
}

export const GuidedBugWithRecordedError: Story = {
  args: { submitFeedback },
  play: async ({ canvasElement }) => {
    const view = await openFeedbackDialog(
      canvasElement,
      '/properties/private-property-id/reviews',
      RECORDED_ERROR,
    )

    expect(view.getByText(/recorded an error while you were here/i)).toBeInTheDocument()
    await userEvent.click(
      view.getByRole('checkbox', { name: /attach it to this report/i }),
    )

    await userEvent.type(view.getByLabelText(/what were you doing/i), 'Opening Reviews')
    await userEvent.type(view.getByLabelText(/what happened/i), 'The page stayed empty')
    await userEvent.type(
      view.getByLabelText(/what did you expect/i),
      'The reviews should have appeared',
    )
    await userEvent.click(view.getByRole('radio', { name: /could not finish/i }))
    await userEvent.click(view.getByRole('button', { name: /send report/i }))

    await waitFor(() => expect(feedbackSpy).toHaveBeenCalledTimes(1))
    expect(submittedData()).toMatchObject({
      kind: 'bug',
      impact: 'cannot_complete',
      clientErrorEventId: RECORDED_ERROR,
    })
    // The guided answers arrive as one labelled body, not three fields.
    expect(submittedData().message).toBe(
      [
        'What I was doing:\nOpening Reviews',
        'What happened:\nThe page stayed empty',
        'What I expected:\nThe reviews should have appeared',
      ].join('\n\n'),
    )
  },
}

/** A full-size retina capture, drawn here so the story needs no fixture file. */
async function retinaScreenshot(): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = 3_024
  canvas.height = 1_964
  const context = canvas.getContext('2d')
  if (!context) throw new Error('expected a 2D canvas')
  context.fillStyle = '#f4f4f5'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#18181b'
  context.font = '64px sans-serif'
  context.fillText('The reviews for this property did not load', 160, 240)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (png) => (png ? resolve(png) : reject(new Error('no PNG'))),
      'image/png',
    ),
  )
  return new File([blob], 'Screenshot 2026-10-16 at 16.02.11.png', { type: 'image/png' })
}

async function pasteImage(target: HTMLElement, file: File) {
  const clipboard = new DataTransfer()
  clipboard.items.add(file)
  await userEvent.click(target)
  await userEvent.paste(clipboard)
}

// The reporter pastes a capture as it is; the form shrinks and re-encodes it
// in the browser, shows exactly what will be sent, and sends it with the text.
export const SuggestionWithPastedScreenshot: Story = {
  args: { submitFeedback },
  play: async ({ canvasElement }) => {
    const view = await openFeedbackDialog(canvasElement, '/inbox')
    await userEvent.click(view.getByRole('radio', { name: /i have an idea/i }))
    const answer = view.getByLabelText(/what would make your work easier/i)
    const screenshot = await retinaScreenshot()

    await pasteImage(answer, screenshot)
    const preview = await view.findByRole(
      'img',
      { name: /screenshot to send/i },
      { timeout: LAZY_CHUNK_TIMEOUT_MS },
    )
    expect(preview).toBeVisible()
    expect(view.getByText(/2560 × 1663/)).toBeInTheDocument()

    const inspect = view.getByRole('button', { name: 'Preview screenshot' })
    await userEvent.click(inspect)
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'Screenshot preview',
    })
    expect(within(dialog).getByRole('img')).toHaveAttribute(
      'src',
      preview.getAttribute('src'),
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(inspect).toHaveFocus())
    expect(feedbackSpy).not.toHaveBeenCalled()

    // Remove drops it; pasting again attaches it again.
    await userEvent.click(view.getByRole('button', { name: /remove screenshot/i }))
    expect(view.queryByRole('img', { name: /screenshot to send/i })).toBeNull()
    await pasteImage(answer, screenshot)
    await view.findByRole('img', { name: /screenshot to send/i })

    await userEvent.type(answer, 'Show a total row under the table')
    await userEvent.click(view.getByRole('button', { name: /send report/i }))

    await waitFor(() => expect(feedbackSpy).toHaveBeenCalledTimes(1))
    const sent = submittedData()
    expect(sent).toMatchObject({ kind: 'suggestion' })
    // Pasting the image left the typed text alone.
    expect(sent.message).toContain('Show a total row under the table')
    const attached = sent.screenshot as { mediaType: string; base64: string }
    expect(['image/webp', 'image/jpeg']).toContain(attached.mediaType)
    expect(atob(attached.base64).length).toBeLessThanOrEqual(
      BETA_FEEDBACK_SCREENSHOT_MAX_BYTES,
    )
  },
}

export const ReturnToDraft: Story = {
  args: { submitFeedback, listFeedback },
  play: async ({ canvasElement }) => {
    const view = await openFeedbackDialog(canvasElement, '/inbox')
    await userEvent.click(view.getByRole('radio', { name: /i have an idea/i }))
    const field = /what would make your work easier/i
    await userEvent.type(view.getByLabelText(field), 'Remember the saved filter')
    await userEvent.click(view.getByRole('tab', { name: 'Your reports' }))
    expect(await view.findByText(/accepted/i)).toBeVisible()
    expect(view.queryByRole('textbox', { name: field })).toBeNull()
    await userEvent.click(view.getByRole('tab', { name: 'Report' }))
    expect(view.getByRole('textbox', { name: field })).toHaveValue(
      'Remember the saved filter',
    )
    expect(feedbackSpy).not.toHaveBeenCalled()
  },
}

export const YourReports: Story = {
  args: { submitFeedback: successfulSubmission, listFeedback },
  play: async ({ canvasElement }) => {
    const view = await openReportsPanel(canvasElement)

    expect(await view.findByText(/accepted/i)).toBeInTheDocument()
    // A plain issue number opens the public tracker in a new tab.
    const issue = view.getByRole('link', { name: /#472/i })
    expect(issue).toHaveAttribute(
      'href',
      'https://github.com/kodes-agency/reputation-key/issues/472',
    )
    expect(issue).toHaveAttribute('target', '_blank')
    expect(issue).toHaveAttribute('rel', 'noopener noreferrer')
    expect(view.getByText(/not sent/i)).toBeInTheDocument()
    expect(view.getByText('Properties · Property · Reviews')).toBeInTheDocument()
    expect(view.getByText(reports[0]!.reference)).toBeVisible()
    // Internal triage vocabulary must never reach the reporter.
    expect(view.queryByText(/severity/i)).toBeNull()
    expect(view.queryByText(/security/i)).toBeNull()
  },
}

// The product ships dark-first; the status tones carry their own light values,
// so they need their own contrast proof (see .storybook/preview.tsx).
export const YourReportsLight: Story = {
  args: { submitFeedback: successfulSubmission, listFeedback },
  parameters: { theme: 'light' },
  play: async ({ canvasElement }) => {
    const view = await openReportsPanel(canvasElement)

    expect(await view.findByText(/this is going to be worked on/i)).toBeInTheDocument()
  },
}

export const OutcomeMarker: Story = {
  args: { submitFeedback: successfulSubmission, listFeedback },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)

    // One accepted report the reporter has never looked at: the entry point
    // says so, in its accessible name as well as the dot.
    // The marker is code-split and fetches first, so allow it to arrive.
    const launcher = await canvas.findByRole(
      'button',
      { name: /1 report updated/i },
      { timeout: LAZY_CHUNK_TIMEOUT_MS },
    )

    await userEvent.click(launcher)
    const view = within(within(document.body).getByRole('dialog'))
    await view.findByRole(
      'radiogroup',
      { name: /what would you like to tell us/i },
      { timeout: LAZY_CHUNK_TIMEOUT_MS },
    )
    await userEvent.click(view.getByRole('tab', { name: /your reports/i }))

    // The outcome is marked New for this visit...
    expect(await view.findByText('New')).toBeInTheDocument()

    // ...and having been seen, the entry point stops announcing it. Close first:
    // an open modal hides everything behind it from the accessibility tree.
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(
        canvas.getByRole('button', {
          name: 'Feedback: report a problem or share an idea',
        }),
      ).toBeInTheDocument(),
    )
  },
}

// Light-surface proof for the warn notice and the layout consent: both carry
// their own token values in light, so axe checks them here (preview.tsx).
export const BugAttachmentsLight: Story = {
  args: { submitFeedback },
  parameters: { theme: 'light' },
  play: async ({ canvasElement }) => {
    const view = await openFeedbackDialog(
      canvasElement,
      '/properties/private-property-id/reviews',
      RECORDED_ERROR,
    )

    expect(view.getByText(/recorded an error while you were here/i)).toBeInTheDocument()
    await userEvent.click(
      view.getByRole('checkbox', { name: /include a masked picture of this page/i }),
    )
    // The preview is what will be sent: a rendered image of rectangles only.
    expect(await view.findByRole('img', { name: /masked layout preview/i })).toBeVisible()
    expect(view.getByText(/this is exactly what is sent/i)).toBeInTheDocument()

    // Remove discards the capture outright.
    await userEvent.click(view.getByRole('button', { name: /remove/i }))
    expect(
      view.queryByRole('checkbox', { name: /include a masked picture of this page/i }),
    ).toBeNull()
  },
}

// ADR 0059: a report-outcome notification links with this anchor, the same way
// the notification row renders it. The launcher must open on "Your reports",
// and consume the anchor so the same notification can open it a second time.
export const OpensFromOutcomeNotification: Story = {
  args: { submitFeedback: successfulSubmission, listFeedback },
  render: (args) => (
    <div className="flex items-center gap-4">
      <BetaFeedbackLauncher {...args} />
      <Link to="." hash={BETA_FEEDBACK_REPORTS_ANCHOR}>
        View reports
      </Link>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)

    for (const attempt of [1, 2]) {
      await userEvent.click(canvas.getByRole('link', { name: 'View reports' }))
      const dialog = within(await within(document.body).findByRole('dialog'))
      const reportsTab = await dialog.findByRole(
        'tab',
        { name: /your reports/i },
        { timeout: LAZY_CHUNK_TIMEOUT_MS },
      )
      expect(reportsTab, `open #${attempt}`).toHaveAttribute('aria-selected', 'true')
      expect(await dialog.findByText(/tracked as/i)).toBeInTheDocument()
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
    }

    // An ordinary open afterwards starts on the form again.
    await userEvent.click(canvas.getByRole('button', { name: /feedback/i }))
    const dialog = within(await within(document.body).findByRole('dialog'))
    expect(
      await dialog.findByRole(
        'tab',
        { name: /^report$/i },
        { timeout: LAZY_CHUNK_TIMEOUT_MS },
      ),
    ).toHaveAttribute('aria-selected', 'true')
  },
}
