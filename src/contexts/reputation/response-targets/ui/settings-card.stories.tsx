// Response target settings — two whole-hour forms over one update action.
// The Cleared story is the contract: a cleared control must render the
// schema's message and never put NaN on the input (React logs that as a
// console error, which the story gate turns into a failure). Out-of-range
// numbers never reach the schema: the input's min/max let the browser's own
// constraint validation stop the submit.
import type { ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, mocked, userEvent, waitFor, within } from 'storybook/test'
import { propertyId } from '#/shared/domain/ids'
import { ResponseTargetSettingsCard } from './settings-card'
import {
  GoogleReviewTargetSummary,
  PrivateFeedbackTargetSummary,
} from './analytics-summary'

const updatePolicy = Object.assign(
  fn(async () => undefined),
  {
    isPending: false,
    error: null,
    isSuccess: false,
    data: null,
  },
) as unknown as ComponentProps<typeof ResponseTargetSettingsCard>['updatePolicy']

const meta: Meta<typeof ResponseTargetSettingsCard> = {
  title: 'Organization/Response Target Settings',
  component: ResponseTargetSettingsCard,
  tags: ['autodocs'],
  args: {
    settings: {
      organization: {
        googleReviewResponse: {
          targetKind: 'google_review_response',
          durationMinutes: 24 * 60,
          policySource: 'builtin_default',
          policyVersion: null,
          lowRating: null,
        },
        privateFeedbackHandling: {
          targetKind: 'private_feedback_handling',
          durationMinutes: 36 * 60,
          policySource: 'organization_policy',
          policyVersion: 1,
          lowRating: null,
        },
      },
      privateFeedbackPropertyOverride: {
        propertyId: propertyId('11111111-1111-4111-8111-111111111111'),
        durationMinutes: null,
        policyVersion: null,
        effectiveDurationMinutes: 36 * 60,
        effectiveSource: 'organization_policy',
      },
    },
    googleReviewSummary: (
      <GoogleReviewTargetSummary
        analytics={{
          targetKind: 'google_review_response',
          measuredCycleCount: 12,
          activeCount: 2,
          currentOverdueCount: 1,
          respondedOnTimeCount: 8,
          respondedLateCount: 1,
          reopenCount: 0,
          historicalOnboardingExcludedCount: 3,
          legacyUnknownExcludedCount: 0,
          averageTimeToResponseMinutes: 400,
          latestTargetMinutes: 2880,
        }}
      />
    ),
    privateFeedbackSummary: (
      <PrivateFeedbackTargetSummary
        analytics={{
          targetKind: 'private_feedback_handling',
          measuredCycleCount: 5,
          activeCount: 1,
          currentOverdueCount: 0,
          handledOnTimeCount: 4,
          handledLateCount: 0,
          reopenCount: 0,
          averageTimeToFirstHandlingMinutes: 90,
        }}
      />
    ),
    updatePolicy,
  },
}
export default meta

type Story = StoryObj<typeof meta>

export const Default: Story = {}

// The page sets targets; how they are kept is folded until someone asks, and then
// says in plain words what each figure counts and what it leaves out.
export const PerformanceIsFoldedUntilOpened: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryAllByRole('term')).toHaveLength(0)
    expect(canvas.queryByRole('heading', { level: 3 })).toBeNull()
    expect(
      canvas.getByText(/^The time from a new, changed or reopened review/),
    ).not.toHaveTextContent(/onboarding/i)

    for (const name of [
      'Show Google review performance',
      'Show private feedback performance',
    ])
      await userEvent.click(canvas.getByRole('button', { name }))

    // Nine Google figures and seven of private feedback, two presses away.
    expect(canvas.getAllByRole('term')).toHaveLength(16)
    for (const label of [
      'Reviews counted',
      'Feedback counted',
      'Not counted: from before you connected Google',
      'Not counted: no saved time',
    ])
      expect(canvas.getByText(label)).toBeVisible()
    expect(canvas.getAllByText('Opened again')).toHaveLength(2)
    for (const name of [
      'Google review response performance',
      'Private feedback performance',
    ])
      expect(
        canvas
          .getByRole('heading', { level: 3, name })
          .closest('[data-slot="collapsible-content"]'),
      ).not.toHaveTextContent(/cycle|onboarding|proof/i)
  },
}

export const PerformanceIsFoldedUntilOpenedLight: Story = {
  ...PerformanceIsFoldedUntilOpened,
  parameters: { theme: 'light' },
}

export const Cleared: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const hours = canvas.getByLabelText('Hours', {
      selector: '#private_feedback_handling-hours',
    })
    await userEvent.clear(hours)
    await userEvent.click(canvas.getAllByRole('button', { name: 'Save target' })[1]!)
    await expect(
      await canvas.findByText('Enter the target in whole hours'),
    ).toBeInTheDocument()
    await expect(hours).toHaveAttribute('aria-invalid', 'true')
    await expect(updatePolicy).not.toHaveBeenCalled()
  },
}

// Each target is a group of its own: Reset puts that group's saved hours back and
// leaves the other group as it is.
export const ResetRestoresTheSavedHours: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('button', { name: 'Reset' })).toBeNull()
    const google = canvas.getByLabelText('Hours', {
      selector: '#google_review_response-hours',
    })
    const feedback = canvas.getByLabelText('Hours', {
      selector: '#private_feedback_handling-hours',
    })
    await userEvent.clear(feedback)
    await userEvent.type(feedback, '48')
    await userEvent.click(await canvas.findByRole('button', { name: 'Reset' }))
    await expect(feedback).toHaveValue(36)
    await expect(google).toHaveValue(24)
    // The actions end the group's panel, with the primary last.
    const save = canvas.getAllByRole('button', { name: 'Save target' })[1]!
    await waitFor(() => expect(save).toBeDisabled())
    expect(save.closest('form')).toContainElement(feedback)
  },
}

// "Answer low-rated reviews sooner" is one switch of the Google group (it saves with
// the group's Save), and the rating it names is the shared rating-threshold select,
// worded "3★ or lower", not a number box.
export const LowRatingTargetIsASwitchAndARatingSelect: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    mocked(updatePolicy).mockClear()
    const sooner = canvas.getByRole('switch', { name: 'Answer low-rated reviews sooner' })
    expect(sooner).not.toBeChecked()
    expect(canvas.queryByRole('combobox', { name: 'Low rating' })).toBeNull()

    await userEvent.click(sooner)
    const rating = await canvas.findByRole('combobox', { name: 'Low rating' })
    expect(rating).toHaveTextContent('2 stars or lower')
    await userEvent.click(rating)
    await userEvent.click(
      await within(document.body).findByRole('option', { name: '3 stars or lower' }),
    )
    expect(rating).toHaveTextContent('3 stars or lower')

    await userEvent.click(canvas.getAllByRole('button', { name: 'Save target' })[0]!)
    await waitFor(() => expect(updatePolicy).toHaveBeenCalledOnce())
    expect(updatePolicy).toHaveBeenCalledWith({
      data: expect.objectContaining({
        scope: 'organization',
        targetKind: 'google_review_response',
        lowRating: { threshold: 3, durationMinutes: 240 },
      }),
    })
  },
}

export const LowRatingTargetIsASwitchAndARatingSelectLight: Story = {
  ...LowRatingTargetIsASwitchAndARatingSelect,
  parameters: { theme: 'light' },
}

// The rule names the low-rating hours, and the ordinary hours can be the ones to change.
// Save judges the values as they are now: it refuses again while they are still wrong,
// and sends them once they are right.
export const SavesAfterTheOtherHoursAreCorrected: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    mocked(updatePolicy).mockClear()
    const save = canvas.getAllByRole('button', { name: 'Save target' })[0]!
    const ordinary = canvas.getByLabelText('Hours', {
      selector: '#google_review_response-hours',
    })
    const setHours = async (field: HTMLElement, hours: string) => {
      await userEvent.clear(field)
      await userEvent.type(field, hours)
    }
    const refusal = 'The low-rating target must not be longer than the ordinary target'

    await userEvent.click(
      canvas.getByRole('switch', { name: 'Answer low-rated reviews sooner' }),
    )
    const low = await canvas.findByLabelText('Within (hours)')
    await setHours(low, '48')
    await userEvent.click(save)
    await expect(await canvas.findByText(refusal)).toBeVisible()

    await setHours(ordinary, '36')
    await userEvent.click(save)
    await waitFor(() => expect(save).toBeEnabled())
    await expect(canvas.getByText(refusal)).toBeVisible()
    await expect(low).toHaveAttribute('aria-invalid', 'true')
    await expect(save).toHaveFocus()
    expect(updatePolicy).not.toHaveBeenCalled()

    await setHours(ordinary, '72')
    // A double click while the first one is being sent sends nothing more.
    mocked(updatePolicy).mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(resolve, 200)),
    )
    await userEvent.dblClick(save)
    await waitFor(() => expect(updatePolicy).toHaveBeenCalledOnce())
    expect(updatePolicy).toHaveBeenCalledWith({
      data: expect.objectContaining({
        durationMinutes: 72 * 60,
        lowRating: { threshold: 2, durationMinutes: 48 * 60 },
      }),
    })
    expect(canvas.queryByText(refusal)).toBeNull()
  },
}
