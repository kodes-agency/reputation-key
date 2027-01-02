import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { phoneWidthFindings } from '#/shared/testing/phone-width'
import { Button } from '#/components/ui/button'
import { ReplyScenarioEditor } from './reply-scenario-editor'
import {
  CUSTOMISED_STATE,
  PREVIEW_ANSWERS,
  scenarioLibrary,
  STORY_PROPERTY_ID,
  storyServer,
} from './reply-scenario-editor.stories.fixtures'

const library = scenarioLibrary()

const meta = {
  title: 'Property/Settings/Replies by situation',
  component: ReplyScenarioEditor,
  parameters: { layout: 'padded' },
  args: {
    propertyId: STORY_PROPERTY_ID,
    library,
    onCommand: fn(storyServer(library, PREVIEW_ANSWERS.review)),
  },
} satisfies Meta<typeof ReplyScenarioEditor>

export default meta
type Story = StoryObj<typeof meta>

async function chooseTone(canvasElement: HTMLElement, tone: string) {
  const canvas = within(canvasElement)
  const group = await canvas.findByRole('radiogroup', { name: 'Tone of voice' })
  await userEvent.click(within(group).getByRole('radio', { name: tone }))
}

async function review(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: 'Review changes' }))
  return canvas.findByRole('region', { name: 'Review the change for Harbor Hotel' })
}

export const NoSettingsYet: Story = {}

async function selectSituation(canvasElement: HTMLElement, name: RegExp) {
  await userEvent.click(
    within(canvasElement).getByRole('combobox', { name: 'Situation' }),
  )
  const option = await within(canvasElement.ownerDocument.body).findByRole('option', {
    name,
  })
  await userEvent.click(option)
}

export const PrivacyLeavesNamesOut: Story = {
  args: {
    library: scenarioLibrary(undefined, {
      voice: { ...library.voice, privacyMode: { value: true, source: 'property' } },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/Privacy mode keeps customer names out/u)).toBeVisible()
    await expect(canvas.queryByText(/Hi Maya/u)).toBeNull()
    const languages = within(canvas.getByRole('radiogroup', { name: 'Show examples in' }))
    await userEvent.click(languages.getByRole('radio', { name: 'BG Bulgarian' }))
    await selectSituation(canvasElement, /Rating only, 4–5 stars/u)
    await expect(
      canvas.getByText(/This rating wording is awaiting review/u),
    ).toBeVisible()
  },
}

export const Customised: Story = {
  args: { library: scenarioLibrary(CUSTOMISED_STATE) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getAllByText(/Set here instead of/u).length).toBeGreaterThan(0)
  },
}

export const PreviewThenSave: Story = {
  play: async ({ args, canvasElement }) => {
    await chooseTone(canvasElement, 'Conversational')
    await expect(within(canvasElement).getByText('Your change')).toBeVisible()
    const region = await review(canvasElement)
    await expect(args.onCommand).toHaveBeenCalledTimes(1)
    await expect(args.onCommand).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'preview', expectedPropertyVersion: 3 }),
    )
    await userEvent.click(
      within(region).getByRole('button', { name: 'Save for Harbor Hotel' }),
    )
    await waitFor(() =>
      expect(args.onCommand).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: 'apply',
          propertyId: STORY_PROPERTY_ID,
          expectedAccountVersion: 7,
          expectedPropertyVersion: 3,
          confirmation: PREVIEW_ANSWERS.review().confirmation,
        }),
      ),
    )
    await expect(
      await within(canvasElement).findByText(/^Saved for Harbor Hotel\./u),
    ).toHaveAttribute('role', 'status')
  },
}

export const CancelWritesNothing: Story = {
  play: async ({ args, canvasElement }) => {
    await chooseTone(canvasElement, 'Formal')
    const region = await review(canvasElement)
    await userEvent.click(within(region).getByRole('button', { name: 'Back to editing' }))
    await expect(args.onCommand).toHaveBeenCalledTimes(1)
    await expect(
      within(canvasElement).getByRole('button', { name: 'Discard changes' }),
    ).toBeVisible()
  },
}

export const ConflictKeepsChoices: Story = {
  args: { onCommand: fn(storyServer(library, PREVIEW_ANSWERS.conflict)) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await chooseTone(canvasElement, 'Conversational')
    await userEvent.click(canvas.getByRole('button', { name: 'Review changes' }))
    await expect(await canvas.findByText('Settings changed')).toBeVisible()
    await expect(canvas.getByText('Your change')).toBeVisible()
  },
}

export const LanguageChangesWhileReviewing: Story = {
  render: function ChangingLanguage(args) {
    const [current, setCurrent] = useState(args.library)
    return (
      <>
        <Button
          type="button"
          onClick={() =>
            setCurrent({
              ...args.library,
              scenarioFacts: { propertyName: 'Harbor Hotel', languageTag: 'en-Latn-GB' },
            })
          }
        >
          Change default language
        </Button>
        <Button type="button" onClick={() => setCurrent(args.library)}>
          Restore previous language
        </Button>
        <ReplyScenarioEditor {...args} library={current} />
      </>
    )
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await chooseTone(canvasElement, 'Conversational')
    await review(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Change default language' }))
    await expect(await canvas.findByText(/Preview again to continue/u)).toBeVisible()
    await userEvent.click(
      canvas.getByRole('button', { name: 'Restore previous language' }),
    )
    await expect(
      canvas.queryByRole('button', { name: 'Save for Harbor Hotel' }),
    ).toBeNull()
    await expect(canvas.getByText('Your change')).toBeVisible()
    await expect(args.onCommand).toHaveBeenCalledTimes(1)
  },
}

export const SplitAndJoinRatings: Story = {
  args: { library: scenarioLibrary(CUSTOMISED_STATE) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await selectSituation(canvasElement, /Rating only, 1–2 stars/u)
    await userEvent.click(
      canvas.getByRole('switch', { name: 'Set 1 and 2 stars separately' }),
    )
    await expect(canvas.getByText(/Closings for written reviews stay out/u)).toBeVisible()
    await expect(
      canvas.getByText('Joining the group again removes these single-star settings:'),
    ).toBeVisible()
  },
}

export const HiddenFromManagers: Story = {
  args: { library: scenarioLibrary(undefined, { canManage: false }) },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole('heading')).toBeNull()
  },
}

/** Managers can inspect the effective parts without access to the private directory. */
export const ManagerReadsApprovedChoices: Story = {
  args: {
    library: {
      ...library,
      canManage: false,
      scenarioState: undefined,
      effectiveScenarios: [5, 1].map((rating) => ({
        rating,
        scope: {
          scenario: 'money' as const,
          language: 'en-Latn' as const,
          topic: 'base' as const,
        },
        namePlacement: null,
        mode: 'refine' as const,
        style: {
          register: 'formal' as const,
          detail: 'specific' as const,
          opening: 'regret' as const,
          order: 'issue_first' as const,
          length: { min: 15, max: 40 },
          variety: true,
        },
        parts: {
          greeting: null,
          contact: rating === 5 ? null : 'Please email desk@example.test.',
          signature: rating === 5 ? 'Harbor Hotel team' : 'Guest Services Manager',
          closing: null,
          emoji: null,
        },
      })),
    },
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Harbor Hotel team')).toBeVisible()
    await expect(canvas.queryByText(/desk@example.test/u)).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('combobox', { name: 'Rating' }))
    await userEvent.click(
      await within(canvasElement.ownerDocument.body).findByRole('option', {
        name: '1 star',
      }),
    )
    await expect(canvas.getByText('Guest Services Manager')).toBeVisible()
    await expect(canvas.getByText('Please email desk@example.test.')).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Review changes' })).toBeNull()
    await expect(args.onCommand).not.toHaveBeenCalled()
  },
}

export const CompareOnSmallScreens: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const doc = canvasElement.ownerDocument
    await expect(canvas.getByText('Example language')).toBeVisible()
    await expect(canvas.getByText('Default')).toBeVisible()
    await expect(phoneWidthFindings(doc)).toEqual([])
    await userEvent.click(
      canvas.getByRole('button', { name: 'Greeting, contact and signature' }),
    )
    const original = doc.documentElement.style.fontSize
    try {
      doc.documentElement.style.fontSize = '125%'
      await expect(phoneWidthFindings(doc)).toEqual([])
    } finally {
      doc.documentElement.style.fontSize = original
    }
  },
}

export const TrialIsLocalToOneExample: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    const tryMode = canvas.getByRole('button', { name: /^Try Close match/u })
    await userEvent.click(tryMode)
    await expect(canvas.getByRole('region', { name: 'Illustration only' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Close illustration' }))
    await expect(tryMode).toHaveFocus()
    await userEvent.click(tryMode)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Try a second example review' }),
    )
    await expect(canvas.queryByRole('region', { name: 'Illustration only' })).toBeNull()
    await userEvent.click(
      canvas.getByRole('button', { name: 'Show the first example review' }),
    )
    await userEvent.click(canvas.getByRole('button', { name: /^Try Close match/u }))
    const languages = within(canvas.getByRole('radiogroup', { name: 'Show examples in' }))
    await userEvent.click(languages.getByRole('radio', { name: 'ES Spanish' }))
    await expect(canvas.queryByRole('region', { name: 'Illustration only' })).toBeNull()
    await userEvent.click(languages.getByRole('radio', { name: 'EN English' }))
    await expect(canvas.queryByRole('region', { name: 'Illustration only' })).toBeNull()
    await expect(canvas.getByRole('button', { name: 'Review changes' })).toBeDisabled()
    await expect(args.onCommand).not.toHaveBeenCalled()
  },
}

export const OmitPartsWithAnEmptyDirectory: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Greeting, contact and signature' }),
    )
    for (const name of ['Contact', 'Signature']) {
      const group = within(canvas.getByRole('radiogroup', { name }))
      await expect(group.getByRole('radio', { name: 'Inherit' })).toBeChecked()
      await userEvent.click(group.getByRole('radio', { name: 'Leave out' }))
      await expect(group.getByRole('radio', { name: 'Leave out' })).toBeChecked()
    }
    await review(canvasElement)
    await expect(args.onCommand).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'preview',
        changes: {
          rows: [
            {
              scenario: 'praise',
              language: 'all',
              topic: 'base',
              set: { contact: { action: 'omit' }, signature: { action: 'omit' } },
              reset: [],
            },
          ],
          details: [],
        },
      }),
    )
  },
}

export const ResolveUnfinishedChoicesBeforeReview: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const review = canvas.getByRole('button', { name: 'Review changes' })
    const length = canvas.getByRole('spinbutton', { name: 'Shortest' })
    await userEvent.click(length)
    await userEvent.tab()
    await expect(review).toBeDisabled()
    await chooseTone(canvasElement, 'Conversational')
    await userEvent.clear(length)
    await userEvent.type(length, '82')
    await userEvent.tab()
    await expect(review).toBeDisabled()
    await userEvent.clear(length)
    await userEvent.type(length, '18')
    await userEvent.tab()
    await expect(review).toBeEnabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Add detail' }))
    await expect(review).toBeDisabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Discard' }))
    await expect(review).toBeEnabled()
    await expect(args.onCommand).not.toHaveBeenCalled()
  },
}
