import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../.storybook/AuthedRouterDecorator'
import { replyLibraryFixture } from '../../../contexts/reputation/library/ui/reply-library.stories.fixtures'
import { SetupPropertiesStep, SetupStepBody } from './setup-properties-step'
import {
  createSetupFnsFixture,
  STORY_ADMIN,
  STORY_MANAGER,
} from './setup.stories.fixtures'

const BERLIN = '20000000-0000-4000-8000-000000000001'
const LISBON = '20000000-0000-4000-8000-000000000002'
const ATHENS = '20000000-0000-4000-8000-000000000003'

const batch = [
  { propertyId: BERLIN, name: 'Hotel Berlin Mitte', countryCode: 'DE' },
  { propertyId: LISBON, name: 'Casa Lisboa', countryCode: 'PT' },
  { propertyId: ATHENS, name: 'Athens Rooms', countryCode: 'GR' },
] as const

/** Stands for what follows the setup: a single Property's rating goal step. */
const THEN_MARKER = 'Then: the Google rating goal'

const imported = batch.map((property) => ({
  propertyId: property.propertyId,
  propertyName: property.name,
}))

/** The whole batch, answered by the importing admin, with a fresh fixture per story. */
const batchArgs = () => ({
  properties: imported,
  viewerUserId: STORY_ADMIN.userId,
  fns: createSetupFnsFixture({ properties: batch }),
})

const meta = {
  title: 'PropertySetup/SetupPropertiesStep',
  component: SetupPropertiesStep,
  parameters: { layout: 'padded' },
  decorators: [AuthedRouterDecorator],
} satisfies Meta<typeof SetupPropertiesStep>

export default meta
type Story = StoryObj<typeof meta>

async function next(canvasElement: HTMLElement) {
  await userEvent.click(within(canvasElement).getByRole('button', { name: /^next$/i }))
}

async function skip(canvasElement: HTMLElement) {
  await userEvent.click(
    within(canvasElement).getByRole('button', { name: /skip for now/i }),
  )
}

/** Answer one property on its own: turn off "same answer for all 3", then pick its option. */
async function answerOneProperty(
  canvasElement: HTMLElement,
  field: RegExp,
  option: string,
) {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('switch', { name: /same answer for all 3/i }))
  await userEvent.click(canvas.getByRole('combobox', { name: field }))
  await userEvent.click(
    await within(canvasElement.ownerDocument.body).findByRole('option', { name: option }),
  )
}

/** Answer the AI question, open the review, and hand back its answers table. */
async function reviewWithAiAnswer(canvasElement: HTMLElement, choice: RegExp) {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('radio', { name: choice }))
  await userEvent.click(canvas.getByRole('button', { name: /review answers/i }))
  return within(await canvas.findByRole('table'))
}

/**
 * Twenty locations get the same questions as one: each keeps its own name,
 * suggested languages, the importing admin as manager, and one consent
 * ceremony whose acknowledgement lists every property. The button names none.
 */
export const ThreePropertiesOneCeremony: Story = {
  args: batchArgs(),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const fns = args.fns as ReturnType<typeof createSetupFnsFixture>

    await expect(
      canvas.findByRole('textbox', { name: 'Public display name for Casa Lisboa' }),
    ).resolves.toHaveValue('Casa Lisboa')
    await expect(canvas.getByText('Question 1 of 4')).toBeVisible()
    await next(canvasElement)

    await expect(
      canvas.getByText(/German for Hotel Berlin Mitte; Portuguese for Casa Lisboa/i),
    ).toBeVisible()
    await next(canvasElement)

    await expect(canvas.getByRole('checkbox', { name: STORY_ADMIN.name })).toBeChecked()
    await next(canvasElement)

    const table = await reviewWithAiAnswer(canvasElement, /turn on ai features/i)
    await expect(table.getByRole('columnheader', { name: 'Review alerts' })).toBeVisible()
    await expect(table.getByRole('rowheader', { name: 'Casa Lisboa' })).toBeVisible()
    await expect(table.getAllByText(STORY_ADMIN.name)).toHaveLength(3)
    const cta = canvas.getByRole('button', { name: 'Enable AI features' })
    await expect(cta).toBeDisabled()
    const acknowledgement = canvas.getByRole('checkbox', {
      name: 'I have read this notice and agree to this data use on behalf of my organization for these 3 properties:',
    })
    await expect(acknowledgement).toHaveAccessibleDescription(
      /^Hotel Berlin Mitte, Casa Lisboa, Athens Rooms\. Required to enable AI features/,
    )
    const readsBeforeSave = fns.listProperties.mock.calls.length
    await userEvent.click(acknowledgement)
    await userEvent.click(cta)

    await expect(canvas.findByText('Setup saved')).resolves.toBeVisible()
    await userEvent.click(canvas.getByText('Open Inbox or setup by property'))
    await expect(
      canvas.getByRole('link', { name: 'Open Inbox for Casa Lisboa' }),
    ).toHaveAttribute('href', `/properties/${LISBON}/reviews?queue=reply`)
    await expect(
      canvas.getByRole('link', { name: 'Setup & guides for Hotel Berlin Mitte' }),
    ).toHaveAttribute('href', `/properties/${BERLIN}/setup`)
    // Saving refreshes the facts; the answered questions stay on screen
    // instead of collapsing into "Nothing left to ask".
    await waitFor(() =>
      expect(fns.listProperties.mock.calls.length).toBeGreaterThan(readsBeforeSave),
    )
    await expect(canvas.queryByText('Nothing left to ask')).toBeNull()
    await expect(fns.enableMerchantAiForProperties).toHaveBeenCalledOnce()
    await expect(fns.enableMerchantAiForProperties).toHaveBeenCalledWith({
      data: expect.objectContaining({
        propertyIds: [BERLIN, LISBON, ATHENS],
        capabilities: ['review_analysis', 'reply_drafting'],
      }),
    })
    await expect(fns.updateProperty).toHaveBeenCalledWith({
      data: { propertyId: LISBON, defaultReplyLanguage: 'pt-Latn' },
    })
    await expect(fns.updateProperty).toHaveBeenCalledWith({
      data: { propertyId: ATHENS, defaultReplyLanguage: 'en-Latn' },
    })
    await expect(fns.updatePropertyResponsibleManagers).toHaveBeenCalledTimes(3)
    await expect(fns.savePropertyPublicDisplayName).toHaveBeenCalledTimes(3)
    await expect(fns.savePropertyPublicDisplayName).toHaveBeenCalledWith({
      data: { propertyId: LISBON, displayName: 'Casa Lisboa' },
    })
    await expect(
      canvas.findByRole('progressbar', { name: /reviews analysed at casa lisboa/i }),
    ).resolves.toBeVisible()
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
  },
}

/** One property answers differently: its own name, language, manager, and "not now". */
export const PerPropertyOverrides: Story = {
  args: batchArgs(),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const fns = args.fns as ReturnType<typeof createSetupFnsFixture>

    const athensName = await canvas.findByRole('textbox', {
      name: 'Public display name for Athens Rooms',
    })
    await userEvent.clear(athensName)
    await userEvent.type(athensName, 'Athens Rooms Piraeus')
    await next(canvasElement)

    await userEvent.click(canvas.getByRole('radio', { name: /choose the language/i }))
    await answerOneProperty(canvasElement, /reply language for athens rooms/i, 'Spanish')
    await next(canvasElement)

    await answerOneProperty(
      canvasElement,
      /review alerts for casa lisboa/i,
      STORY_MANAGER.name,
    )
    await next(canvasElement)

    await userEvent.click(canvas.getByRole('radio', { name: /turn on ai features/i }))
    await userEvent.click(canvas.getByRole('switch', { name: /same answer for all 3/i }))
    await userEvent.click(
      canvas.getByRole('switch', { name: /ai features for athens rooms/i }),
    )
    await userEvent.click(canvas.getByRole('button', { name: /review answers/i }))

    const acknowledgement = await canvas.findByRole('checkbox', {
      name: /I have read this notice and agree .* for these 2 properties:$/i,
    })
    // The property answered "not now" is not in the consent.
    await expect(acknowledgement).toHaveAccessibleDescription(
      /^Hotel Berlin Mitte, Casa Lisboa\. Required/,
    )
    await userEvent.click(acknowledgement)
    await userEvent.click(canvas.getByRole('button', { name: 'Enable AI features' }))

    await expect(canvas.findByText('Setup saved')).resolves.toBeVisible()
    await expect(fns.deferMerchantAiDecision).toHaveBeenCalledOnce()
    await expect(fns.deferMerchantAiDecision).toHaveBeenCalledWith({
      data: { propertyId: ATHENS },
    })
    await expect(fns.updateProperty).toHaveBeenCalledWith({
      data: { propertyId: ATHENS, defaultReplyLanguage: 'es-Latn' },
    })
    await expect(fns.savePropertyPublicDisplayName).toHaveBeenCalledWith({
      data: { propertyId: ATHENS, displayName: 'Athens Rooms Piraeus' },
    })
    await expect(fns.savePropertyPublicDisplayName).toHaveBeenCalledWith({
      data: { propertyId: BERLIN, displayName: 'Hotel Berlin Mitte' },
    })
    await expect(fns.updatePropertyResponsibleManagers).toHaveBeenCalledWith({
      data: expect.objectContaining({
        propertyId: LISBON,
        managerUserIds: [STORY_MANAGER.userId],
      }),
    })
  },
}

/** Clearing every manager forgets the per-property picks made before it. */
export const ClearingManagersForgetsOverrides: Story = {
  args: batchArgs(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)

    await canvas.findByText('Question 1 of 4')
    await next(canvasElement)
    await next(canvasElement)
    await answerOneProperty(
      canvasElement,
      /review alerts for casa lisboa/i,
      STORY_MANAGER.name,
    )

    await userEvent.click(canvas.getByRole('checkbox', { name: STORY_ADMIN.name }))
    await expect(
      canvas.queryByRole('switch', { name: /same answer for all 3/i }),
    ).toBeNull()
    await userEvent.click(canvas.getByRole('checkbox', { name: STORY_MANAGER.name }))
    await userEvent.click(canvas.getByRole('switch', { name: /same answer for all 3/i }))

    await expect(
      canvas.getByRole('combobox', { name: /review alerts for casa lisboa/i }),
    ).toHaveTextContent('Same as above')
  },
}

/** Skipping every question saves nothing: the checklist keeps the steps, the name stays automatic. */
export const NotNowAndSkip: Story = {
  args: {
    properties: [imported[0]!],
    viewerUserId: STORY_ADMIN.userId,
    fns: createSetupFnsFixture({ properties: [batch[0]] }),
    then: <p>{THEN_MARKER}</p>,
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const fns = args.fns as ReturnType<typeof createSetupFnsFixture>

    // What follows the setup (a single Property's rating goal) waits for its results.
    await expect(canvas.queryByText(THEN_MARKER)).toBeNull()
    await userEvent.click(await canvas.findByRole('button', { name: /skip for now/i }))
    await skip(canvasElement)
    await skip(canvasElement)

    const table = await reviewWithAiAnswer(canvasElement, /not now/i)
    const row = table.getByRole('row', { name: /Hotel Berlin Mitte/ })
    await expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['Skipped', 'Skipped', 'Skipped', 'Not now', 'Already set'])
    await expect(
      canvas.queryByRole('checkbox', { name: /I have read this notice/i }),
    ).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: 'Save setup' }))

    await expect(canvas.findByText('Setup saved')).resolves.toBeVisible()
    await expect(canvas.getByText(THEN_MARKER)).toBeVisible()
    await expect(fns.deferMerchantAiDecision).toHaveBeenCalledOnce()
    await expect(fns.updateProperty).not.toHaveBeenCalled()
    await expect(fns.savePropertyPublicDisplayName).not.toHaveBeenCalled()
    await expect(fns.updatePropertyResponsibleManagers).not.toHaveBeenCalled()
    await expect(fns.enableMerchantAiForProperties).not.toHaveBeenCalled()
    await expect(fns.saveReplyVoice).not.toHaveBeenCalled()
  },
}

/**
 * The name opens as the property's own. Emptied, it cannot be the answer; a
 * typed name is what the review shows and what is saved.
 */
export const RenameThePublicDisplayName: Story = {
  args: {
    properties: [{ propertyId: BERLIN, propertyName: 'KODES agency' }],
    viewerUserId: STORY_ADMIN.userId,
    fns: createSetupFnsFixture({
      properties: [{ propertyId: BERLIN, name: 'KODES agency', countryCode: 'BG' }],
    }),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const fns = args.fns as ReturnType<typeof createSetupFnsFixture>

    const name = await canvas.findByRole('textbox', { name: 'Public display name' })
    await expect(name).toHaveValue('KODES agency')
    await userEvent.clear(name)
    await next(canvasElement)
    await expect(canvas.getByText('Enter a name, or skip this question.')).toBeVisible()

    await userEvent.type(name, 'KODES')
    await next(canvasElement)
    await skip(canvasElement)
    await skip(canvasElement)

    const table = await reviewWithAiAnswer(canvasElement, /not now/i)
    await expect(table.getByText('KODES')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Save setup' }))

    await expect(canvas.findByText('Setup saved')).resolves.toBeVisible()
    await expect(fns.savePropertyPublicDisplayName).toHaveBeenCalledOnce()
    await expect(fns.savePropertyPublicDisplayName).toHaveBeenCalledWith({
      data: { propertyId: BERLIN, displayName: 'KODES' },
    })
  },
}

/** A failed write is reported per property and retried on its own. */
export const RetryAFailedAnswer: Story = {
  args: {
    properties: imported.slice(0, 2),
    viewerUserId: STORY_ADMIN.userId,
    fns: createSetupFnsFixture({
      properties: batch.slice(0, 2),
      failLanguageFor: [LISBON],
    }),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const fns = args.fns as ReturnType<typeof createSetupFnsFixture>

    await canvas.findByText('Question 1 of 4')
    await next(canvasElement)
    await next(canvasElement)
    await next(canvasElement)
    await userEvent.click(await canvas.findByRole('radio', { name: /not now/i }))
    await userEvent.click(canvas.getByRole('button', { name: /review answers/i }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Save setup' }))

    await expect(canvas.findByText('Some answers were not saved')).resolves.toBeVisible()
    // The fixture's failure is not a refusal the server worded, so the list
    // prints the one generic sentence and not the error's own text.
    await expect(
      canvas.getByText(/Reply language: Couldn't save this setting\. Try again\./),
    ).toBeVisible()
    await expect(canvas.queryByText(/could not be reached/)).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: /try again/i }))

    await expect(canvas.findByText('Setup saved')).resolves.toBeVisible()
    await waitFor(() => expect(fns.updateProperty).toHaveBeenCalledTimes(3))
    await expect(fns.deferMerchantAiDecision).toHaveBeenCalledTimes(2)
  },
}

/** A relinked property that is already configured is not asked again. */
export const NothingLeftToAsk: Story = {
  args: {
    properties: [imported[0]!],
    viewerUserId: STORY_ADMIN.userId,
    fns: createSetupFnsFixture({
      properties: [
        {
          ...batch[0],
          publicDisplayNameConfirmed: true,
          defaultReplyLanguage: 'de-Latn',
          aiEnabled: true,
          managerIds: [STORY_MANAGER.userId],
        },
      ],
    }),
    then: <p>{THEN_MARKER}</p>,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.findByText('Nothing left to ask')).resolves.toBeVisible()
    await expect(
      canvas.getByRole('link', { name: 'Open Inbox for Hotel Berlin Mitte' }),
    ).toHaveAttribute('href', `/properties/${BERLIN}/reviews?queue=reply`)
    await expect(
      canvas.getByRole('link', { name: 'Setup & guides for Hotel Berlin Mitte' }),
    ).toHaveAttribute('href', `/properties/${BERLIN}/setup`)
    await expect(canvas.queryByRole('group', { name: /set up properties/i })).toBeNull()
    // Nothing to ask, so what follows the setup follows at once.
    await expect(canvas.getByText(THEN_MARKER)).toBeVisible()
  },
}

function replyVoiceArgs(count: number, defaultReplyLanguage: 'en-Latn' | 'de-Latn') {
  return {
    properties: imported.slice(0, count),
    viewerUserId: STORY_ADMIN.userId,
    fns: createSetupFnsFixture({
      properties: batch.slice(0, count).map((property) => ({
        ...property,
        publicDisplayNameConfirmed: true,
        defaultReplyLanguage,
        aiEnabled: true,
        managerIds: [STORY_ADMIN.userId],
        replyVoiceConfigured: false,
      })),
    }),
  }
}

async function openSignerField(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const title = await canvas.findByRole('textbox', { name: /^Signer title/u })
  return { canvas, title }
}

export const FirstPropertySetsReplyVoice: Story = {
  args: replyVoiceArgs(1, 'de-Latn'),
  play: async ({ canvasElement, args }) => {
    const { canvas, title } = await openSignerField(canvasElement)
    const fns = args.fns as ReturnType<typeof createSetupFnsFixture>
    await expect(canvas.getByText('Live preview')).toBeVisible()
    await expect(
      canvas.getByText('Dear Maria, Thank you for telling us about your experience.'),
    ).toBeVisible()
    await expect(
      within(canvas.getByRole('region', { name: 'Reply preview' })).getByText(
        /Hi Maria,/,
      ),
    ).toBeVisible()
    await userEvent.type(title, 'General Manager')
    await userEvent.click(canvas.getByRole('button', { name: 'Review answers' }))
    const table = within(await canvas.findByRole('table'))
    await expect(table.getByText('Set · emoji off · General Manager')).toBeVisible()
    await expect(fns.saveReplyVoice).not.toHaveBeenCalled()
    await userEvent.click(await canvas.findByRole('button', { name: 'Save setup' }))

    await expect(canvas.findByText('Setup saved')).resolves.toBeVisible()
    await expect(fns.saveReplyVoice).toHaveBeenCalledOnce()
    await expect(fns.saveReplyVoice).toHaveBeenCalledWith({
      data: {
        propertyId: BERLIN,
        scope: 'property',
        expectedVersion: 0,
        set: { useFirstName: true, signerTitle: 'General Manager', emojiMode: 'off' },
        reset: [],
      },
    })
  },
}
export const SeparateSigners: Story = {
  args: replyVoiceArgs(2, 'en-Latn'),
  play: async ({ canvasElement, args }) => {
    const { canvas, title } = await openSignerField(canvasElement)
    const fns = args.fns as ReturnType<typeof createSetupFnsFixture>
    await userEvent.type(title, 'Berlin office')
    await userEvent.click(canvas.getByRole('radio', { name: /Formal/ }))
    await userEvent.click(
      canvas.getByRole('button', { name: /Use this greeting for all 2 properties/ }),
    )
    await userEvent.click(
      canvas.getByRole('combobox', { name: 'Property for reply voice' }),
    )
    await userEvent.click(
      await within(canvasElement.ownerDocument.body).findByRole('option', {
        name: 'Casa Lisboa',
      }),
    )
    expect(canvas.getByRole('textbox', { name: /^Signer title/u })).toHaveValue('')
    await userEvent.type(
      canvas.getByRole('textbox', { name: /^Signer title/u }),
      'Lisbon office',
    )
    await userEvent.click(canvas.getByRole('button', { name: 'Review answers' }))
    expect(fns.saveReplyVoice).not.toHaveBeenCalled()
    await userEvent.click(await canvas.findByRole('button', { name: 'Save setup' }))
    await expect(canvas.findByText('Setup saved')).resolves.toBeVisible()
    expect(fns.saveReplyVoice).toHaveBeenCalledTimes(2)
    for (const [propertyId, signerTitle] of [
      [BERLIN, 'Berlin office'],
      [LISBON, 'Lisbon office'],
    ]) {
      expect(fns.saveReplyVoice).toHaveBeenCalledWith({
        data: {
          propertyId,
          scope: 'property',
          expectedVersion: 0,
          set: {
            useFirstName: true,
            signerTitle,
            emojiMode: 'off',
            greetingStyle: { positive: 'dear', negative: 'dear' },
          },
          reset: [],
        },
      })
    }
  },
}

export const GuidedReplyStyle: Story = {
  args: batchArgs(),
  render: ({ fns, viewerUserId }) => {
    const { voice, voiceVersion } = replyLibraryFixture()
    return (
      <SetupStepBody
        focus="style"
        viewerUserId={viewerUserId}
        fns={fns}
        then={<p>Return to guides</p>}
        ready={{
          status: 'ready',
          notice: null,
          members: new Map(),
          facts: [
            {
              propertyId: BERLIN,
              propertyName: 'Hotel Berlin Mitte',
              countryCode: 'DE',
              publicDisplayName: null,
              publicDisplayNameConfirmed: false,
              replyLanguage: null,
              aiDecided: false,
              managerIds: [],
              eligibleManagerIds: [],
              replyVoiceConfigured: false,
              replyVoice: voice,
              replyVoiceVersion: voiceVersion,
            },
          ],
        }}
      />
    )
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const click = async (name: RegExp) =>
      userEvent.click(await canvas.findByRole('button', { name }))
    await userEvent.click(canvas.getByRole('radio', { name: /Formal/ }))
    await click(/^Next/)
    await click(/^Next/)
    await userEvent.type(canvas.getByRole('textbox', { name: /^Who signs/ }), 'Marcus')
    await expect(canvas.getByRole('region', { name: 'Reply preview' })).toHaveTextContent(
      'Marcus',
    )
    await click(/Review answers/)
    await expect(canvas.getByText('Review and save')).toBeVisible()
    await expect(canvas.getByText(/Greeting and signature/)).toHaveTextContent(
      /Formal.*Marcus/,
    )
    await click(/Save setup/)
    await expect(canvas.findByText('Setup saved')).resolves.toBeVisible()
    await expect(args.fns.updateProperty).toHaveBeenCalledWith({
      data: expect.objectContaining({
        propertyId: BERLIN,
        requireUnsetReplyLanguage: true,
      }),
    })
    await expect(args.fns.saveReplyVoice).toHaveBeenCalledTimes(1)
    await expect(args.fns.enableMerchantAiForProperties).not.toHaveBeenCalled()
    await expect(args.fns.updatePropertyResponsibleManagers).not.toHaveBeenCalled()
  },
}
