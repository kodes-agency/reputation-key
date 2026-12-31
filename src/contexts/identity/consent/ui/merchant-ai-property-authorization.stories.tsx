// One property's AI authorization, as the property's AI settings section
// renders it: consent against the served notice, then enable, change or turn
// off. The property is fixed by the caller, so there is no selector, and reply
// language is set in the Replies section rather than beside the consent.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import {
  AuthedRouterDecorator,
  withRole,
} from '../../../../../.storybook/AuthedRouterDecorator'
import type { Action } from '#/components/hooks/use-action'
import { MERCHANT_AI_NOTICE } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import {
  AI_CONSENT_ACKNOWLEDGEMENT,
  consentToAi,
} from './merchant-ai-consent.stories.play'
import {
  MerchantAiPropertyAuthorization,
  type MerchantAiChangeInput,
  type MerchantAiPropertyAuthorizationProps,
} from './merchant-ai-property-authorization'
type MerchantAiSnapshot = MerchantAiPropertyAuthorizationProps['snapshot']

const PROPERTY_ID = '10000000-0000-4000-8000-000000000001'
const property = {
  id: PROPERTY_ID,
  name: 'Harbor & Pine — A very long property name for narrow screens',
  googleBindingState: 'active' as const,
}

const disabled: MerchantAiSnapshot = {
  organizationId: 'org-story',
  propertyId: PROPERTY_ID,
  state: 'disabled',
  authorizationLineageId: null,
  capabilities: [],
  capabilityRuntimeProfileVersions: {},
  capabilityEpochs: {
    review_analysis: 0,
    reply_drafting: 0,
    property_trends: 0,
  },
  authorizedSourceEpoch: 0,
  analysisStartSequence: 0,
  stateVersion: 0,
  noticeVersion: MERCHANT_AI_NOTICE.version,
  noticeDigest: MERCHANT_AI_NOTICE.digest,
  sourcePolicyId: 'google-business-profile-source-policy-v1',
  routingPolicyVersion: 1,
  processingRegion: 'global',
  providerDeploymentProfileVersion: 'private-beta-global-v1',
  redactionProfileFamily: 'gbp-review-global-v1',
}

const enabled: MerchantAiSnapshot = {
  ...disabled,
  state: 'enabled',
  authorizationLineageId: '20000000-0000-4000-8000-000000000001',
  capabilities: ['review_analysis', 'reply_drafting'],
  capabilityRuntimeProfileVersions: {
    review_analysis: 'review-analysis-runtime-v1',
    reply_drafting: 'reply-drafting-runtime-v1',
  },
  capabilityEpochs: {
    review_analysis: 1,
    reply_drafting: 1,
    property_trends: 1,
  },
  authorizedSourceEpoch: 7,
  analysisStartSequence: 0,
  stateVersion: 1,
}

const SERVED_NOTICE = {
  noticeVersion: MERCHANT_AI_NOTICE.version,
  noticeDigest: MERCHANT_AI_NOTICE.digest,
}
const CAPABILITY_LABELS = [/^review analysis/i, /^reply drafting/i]
// What the server says when the notice changed between reading and consenting:
// a 409 refusal, whose sentence the section shows as written.
const NOTICE_CHANGED =
  'The AI data-use notice changed. Reload it, review it, and confirm again.'

/**
 * The route hands the commands down as useActionMutation Actions: callable, with
 * the mutation's own state beside. The wrapper calls through to the spy, so a
 * story still reads what was sent, and never marks the spy itself in flight.
 */
function asAction<TInput>(
  run: (input: TInput) => Promise<MerchantAiSnapshot>,
  state: Readonly<{ isPending?: boolean }> = {},
): Action<TInput, MerchantAiSnapshot> {
  return Object.assign((input: TInput) => run(input), {
    isPending: state.isPending ?? false,
    error: null,
    isSuccess: false,
    data: null,
  })
}

const enableAction = fn(async (_input: { data: { acknowledgement: unknown } }) => enabled)
const refusedEnableAction = fn(
  async (_input: { data: { acknowledgement: unknown } }): Promise<MerchantAiSnapshot> => {
    throw new ServerFunctionError(
      'MerchantAiAuthorizationError',
      NOTICE_CHANGED,
      'notice_mismatch',
      409,
    )
  },
)
const changeAction = fn(async (input: MerchantAiChangeInput) => ({
  ...enabled,
  capabilities: input.data.capabilities,
  stateVersion: enabled.stateVersion + 1,
}))
const revokeAction = fn(async (_input: { data: Record<string, unknown> }) => ({
  ...enabled,
  state: 'revoked' as const,
  capabilities: [],
  capabilityRuntimeProfileVersions: {},
  capabilityEpochs: {
    review_analysis: enabled.capabilityEpochs.review_analysis + 1,
    reply_drafting: enabled.capabilityEpochs.reply_drafting + 1,
    property_trends: enabled.capabilityEpochs.property_trends + 1,
  },
  stateVersion: enabled.stateVersion + 1,
}))

const meta = {
  title: 'Settings/MerchantAiPropertyAuthorization',
  component: MerchantAiPropertyAuthorization,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  decorators: [
    AuthedRouterDecorator,
    (Story) => (
      <div className="max-w-4xl p-4">
        <Story />
      </div>
    ),
  ],
  args: {
    property,
    notice: MERCHANT_AI_NOTICE,
    enable: asAction(enableAction),
    change: asAction(changeAction),
    revoke: asAction(revokeAction),
  },
} satisfies Meta<typeof MerchantAiPropertyAuthorization>

export default meta
type Story = StoryObj<typeof meta>

export const AwaitingConsent: Story = {
  args: { snapshot: disabled },
  play: async ({ canvasElement }) => {
    enableAction.mockClear()
    const canvas = within(canvasElement)
    await expect(canvas.queryByLabelText(/password/i)).not.toBeInTheDocument()
    await expect(
      canvas.queryByRole('checkbox', { name: /^property trends/i }),
    ).not.toBeInTheDocument()
    await expect(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    ).toHaveAccessibleName(
      `I have read this notice and agree to this data use for ${property.name} on behalf of my organization.`,
    )
    await consentToAi(canvasElement, property.name)
    await waitFor(() => expect(enableAction).toHaveBeenCalledOnce())
    // Consent names the notice that was on screen, not a password.
    expect(enableAction.mock.calls[0]?.[0].data.acknowledgement).toEqual(SERVED_NOTICE)
    expect(await canvas.findByText('On')).toBeInTheDocument()
    // The next consent is acknowledged afresh.
    expect(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    ).not.toBeChecked()
  },
}

// A refused consent says why, in the server's words, in the confirmation it was
// given in, which stays open; it leaves AI off and asks for the acknowledgement
// again.
export const ConsentRefused: Story = {
  args: { snapshot: disabled, enable: asAction(refusedEnableAction) },
  play: async ({ canvasElement }) => {
    refusedEnableAction.mockClear()
    const canvas = within(canvasElement)
    await consentToAi(canvasElement, property.name)
    await waitFor(() => expect(refusedEnableAction).toHaveBeenCalledOnce())
    const page = within(canvasElement.ownerDocument.body)
    expect(await page.findByText(NOTICE_CHANGED)).toBeVisible()
    expect(page.getByRole('alertdialog')).toBeVisible()
    // The page stays behind the open dialog, hidden from the accessibility tree.
    expect(canvas.getByText('Off')).toBeInTheDocument()
    expect(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT, hidden: true }),
    ).not.toBeChecked()
    expect(
      canvas.getByRole('button', { name: /^enable ai features$/i, hidden: true }),
    ).toBeDisabled()
  },
}

// The route owns the commands and reports them in flight: while one runs,
// nothing can be consented to, re-selected or turned off a second time.
export const CommandInFlight: Story = {
  args: { snapshot: enabled, revoke: asAction(revokeAction, { isPending: true }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('button', { name: /turn off ai features/i }),
    ).toBeDisabled()
    await expect(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    ).toBeDisabled()
    for (const label of CAPABILITY_LABELS) {
      await expect(canvas.getByRole('checkbox', { name: label })).toBeDisabled()
    }
  },
}

export const EnabledSelectiveControls: Story = {
  args: { snapshot: enabled },
  play: async ({ canvasElement }) => {
    changeAction.mockClear()
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    ).toBeDisabled()
    await userEvent.click(canvas.getByRole('checkbox', { name: /^reply drafting/i }))
    await expect(canvas.getByText(MERCHANT_AI_NOTICE.payload.title)).toBeVisible()
    const save = canvas.getByRole('button', { name: /save feature access/i })
    await expect(save).toBeDisabled()
    await userEvent.click(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    )
    await userEvent.click(save)
    await waitFor(() => expect(changeAction).toHaveBeenCalledOnce())
    expect(changeAction.mock.calls[0]?.[0].data).toMatchObject({
      capabilities: ['review_analysis'],
      acknowledgement: SERVED_NOTICE,
    })
    await expect(
      canvas.getByRole('checkbox', { name: /^review analysis/i }),
    ).toBeChecked()
    await expect(
      canvas.getByRole('checkbox', { name: /^reply drafting/i }),
    ).not.toBeChecked()
    await expect(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    ).not.toBeChecked()
  },
}

// The capability choice is a group that saves: Reset shows once it differs from
// the saved one, puts it back and clears the tick given for the edit; Turn off
// leads the row and Save feature access is last.
export const EnabledResetPutsTheSavedChoiceBack: Story = {
  args: { snapshot: enabled },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument()

    await userEvent.click(canvas.getByRole('checkbox', { name: /^reply drafting/i }))
    await userEvent.click(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    )
    const row = canvas.getByRole('button', { name: 'Reset' }).parentElement!
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Turn off AI features',
      'Reset',
      'Save feature access',
    ])
    await userEvent.click(canvas.getByRole('button', { name: 'Reset' }))

    for (const label of CAPABILITY_LABELS) {
      await expect(canvas.getByRole('checkbox', { name: label })).toBeChecked()
    }
    await expect(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    ).not.toBeChecked()
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument(),
    )
    // The footer that holds Reset has no form and no field of its own: the focus goes to
    // the first control of the card, not to the page.
    const [firstCapability] = CAPABILITY_LABELS
    await expect(canvas.getByRole('checkbox', { name: firstCapability })).toHaveFocus()
  },
}

// A re-versioned consent notice must be submittable WITHOUT touching the
// capability set. Before this was fixed the Save button stayed disabled here, and
// the only way to re-consent was to drop a capability and re-add it — which
// briefly revoked it, wrote an extra evidence row and bumped that capability's
// epoch twice. The snapshot below is the shape a merchant is in the moment a new
// notice ships: identical capabilities, stale notice version and digest.
export const ReconsentAfterNoticeReversion: Story = {
  args: {
    snapshot: {
      ...enabled,
      noticeVersion: 'merchant-ai-notice-2026-08-15.v1',
      noticeDigest: 'a'.repeat(64),
    },
  },
  play: async ({ canvasElement }) => {
    changeAction.mockClear()
    const canvas = within(canvasElement)
    for (const label of CAPABILITY_LABELS) {
      expect(canvas.getByRole('checkbox', { name: label })).toBeChecked()
    }
    await userEvent.click(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    )
    const save = canvas.getByRole('button', { name: /save feature access/i })
    expect(save).toBeEnabled()
    await userEvent.click(save)
    await waitFor(() => expect(changeAction).toHaveBeenCalledOnce())
    // Re-consent re-affirms the same set; nothing is dropped on the way through.
    expect(changeAction.mock.calls[0]?.[0].data.capabilities).toEqual([
      'review_analysis',
      'reply_drafting',
    ])
  },
}

// The 11-01 notice requires renewal only when drafting is enabled.
export const ReconsentForDraftingV2: Story = {
  args: {
    snapshot: {
      ...enabled,
      noticeVersion: 'merchant-ai-notice-2026-10-30.v1',
      noticeDigest: 'dadad7b81dbda360678fc57f7265b104c7311cbc213f877f32306c53b4852a5e',
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const save = canvas.getByRole('button', { name: /save feature access/i })
    const acknowledgement = canvas.getByRole('checkbox', {
      name: AI_CONSENT_ACKNOWLEDGEMENT,
    })

    await userEvent.click(acknowledgement)
    await expect(save).toBeEnabled()

    // Both selections need consent, even with the same notice still in view.
    await userEvent.click(canvas.getByRole('checkbox', { name: /^review analysis/i }))
    await expect(acknowledgement).not.toBeChecked()
    await expect(save).toBeDisabled()
    await userEvent.click(acknowledgement)
    await expect(save).toBeEnabled()
  },
}

// ADR 0075: a Property whose AI is on moves to a newer notice by itself. Until the
// update lands, a head on a notice that is no longer in force is Paused, never
// "On": the badge says so, a plain sentence says why, and turning AI off stays
// available.
const lapsed: MerchantAiSnapshot = {
  ...enabled,
  noticeVersion: 'merchant-ai-notice-2026-09-15.v1',
  noticeDigest: '6c98ae3bb57b5b142afed1749a1b9f59be8d6ca7edaca3250e39055897289a9c',
}

export const PausedNeedsAttention: Story = {
  args: { snapshot: lapsed },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Paused — needs attention')).toBeVisible()
    await expect(canvas.queryByText('On')).not.toBeInTheDocument()
    await expect(canvas.getByText(/the automatic update is waiting/i)).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: /turn off ai features/i }),
    ).toBeEnabled()
  },
}

export const PausedUntilGoogleIsReconnected: Story = {
  args: {
    property: { ...property, googleBindingState: 'disconnected' },
    snapshot: lapsed,
  },
  decorators: [withRole('AccountAdmin')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Paused — needs attention')).toBeVisible()
    await expect(canvas.getByText('Reconnect Google')).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: /turn off ai features/i }),
    ).toBeEnabled()
  },
}

// Reply Drafting's data use is unchanged, so its earlier consent stays in force.
export const DraftingKeepsItsConsent: Story = {
  args: {
    snapshot: {
      ...enabled,
      noticeVersion: 'merchant-ai-notice-2026-11-01.v1',
      noticeDigest: 'e9574380fd1ba5f4b7bd7b9899bc5e6bdf371f9d9871584f33c5c1e6131290ef',
      capabilities: ['reply_drafting'],
    },
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }))
    expect(c.getByRole('button', { name: /save feature access/i })).toBeDisabled()
  },
}

// The 11-06 notice requires renewal only when Review Analysis is enabled.
export const ReconsentForAnalysisCorrections: Story = {
  args: {
    snapshot: {
      ...enabled,
      noticeVersion: 'merchant-ai-notice-2026-11-01.v1',
      noticeDigest: 'e9574380fd1ba5f4b7bd7b9899bc5e6bdf371f9d9871584f33c5c1e6131290ef',
    },
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }))
    await expect(c.getByRole('button', { name: /save feature access/i })).toBeEnabled()
  },
}

export const Revoked: Story = {
  args: {
    snapshot: {
      ...enabled,
      state: 'revoked',
      capabilities: [],
      capabilityRuntimeProfileVersions: {},
      capabilityEpochs: {
        review_analysis: 2,
        reply_drafting: 2,
        property_trends: 2,
      },
      stateVersion: 2,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('button', { name: /enable ai features/i }),
    ).toBeInTheDocument()
    expect(
      canvas.queryByRole('button', { name: /turn off ai features/i }),
    ).not.toBeInTheDocument()
    for (const label of CAPABILITY_LABELS) {
      expect(canvas.getByRole('checkbox', { name: label })).toBeChecked()
    }
    expect(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    ).not.toBeChecked()
  },
}

// Withdrawing consent needs no acknowledgement; only granting it does.
export const TurnOffWithoutAcknowledgement: Story = {
  args: { snapshot: enabled },
  play: async ({ canvasElement }) => {
    revokeAction.mockClear()
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('checkbox', { name: AI_CONSENT_ACKNOWLEDGEMENT }),
    ).not.toBeChecked()
    await userEvent.click(canvas.getByRole('button', { name: /turn off ai features/i }))
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(page.getByRole('button', { name: /^turn off$/i }))
    await waitFor(() => expect(revokeAction).toHaveBeenCalledOnce())
    expect(revokeAction.mock.calls[0]?.[0]).toEqual({
      data: expect.not.objectContaining({ acknowledgement: expect.anything() }),
    })
  },
}

export const GoogleSourceUnavailableForPropertyManager: Story = {
  args: {
    property: { ...property, googleBindingState: 'disconnected' },
    snapshot: enabled,
  },
  decorators: [withRole('PropertyManager')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText(
        /ask an account admin to connect Google and confirm this property's Business Profile/i,
      ),
    ).toBeVisible()
    await expect(
      canvas.queryByRole('link', { name: /open Google integrations/i }),
    ).toBeNull()
    await expect(
      canvas.queryByRole('link', { name: /review property import/i }),
    ).toBeNull()
  },
}

export const GoogleSourceUnavailableForAccountAdmin: Story = {
  args: {
    property: { ...property, googleBindingState: 'disconnected' },
    snapshot: enabled,
  },
  decorators: [withRole('AccountAdmin')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const integrations = canvas.getByRole('link', { name: /open Google integrations/i })
    const propertyImport = canvas.getByRole('link', { name: /review property import/i })
    await expect(integrations).toBeVisible()
    await expect(integrations).toHaveAttribute('href', '/settings/integrations')
    await expect(propertyImport).toBeVisible()
    await expect(propertyImport).toHaveAttribute('href', '/properties/import-google')

    integrations.addEventListener('click', (event) => event.preventDefault(), {
      once: true,
    })
    await userEvent.click(integrations)
  },
}
