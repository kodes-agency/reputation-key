// The AI settings route owns the enable / change / turn-off Actions: it builds
// them with useActionMutation and hands them down. The component used to keep a
// pending flag of its own beside them, so a command the route reported in flight
// left the consent controls live. These render the section with one Action in
// flight and read the controls' disabled state from the server markup.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Action } from '#/components/hooks/use-action'
import { MERCHANT_AI_NOTICE } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import type { MerchantAiSnapshot } from '#/contexts/identity/public-api'
import {
  MerchantAiPropertyAuthorization,
  type MerchantAiPropertyAuthorizationProps,
} from './merchant-ai-property-authorization'

const PROPERTY_ID = '10000000-0000-4000-8000-000000000001'

const enabled: MerchantAiSnapshot = {
  organizationId: 'org-1',
  propertyId: PROPERTY_ID,
  state: 'enabled',
  authorizationLineageId: '20000000-0000-4000-8000-000000000001',
  capabilities: ['review_analysis', 'reply_drafting', 'property_trends'],
  capabilityRuntimeProfileVersions: {
    review_analysis: 'review-analysis-runtime-v1',
    reply_drafting: 'reply-drafting-runtime-v1',
    property_trends: 'property-trends-runtime-v1',
  },
  capabilityEpochs: { review_analysis: 1, reply_drafting: 1, property_trends: 1 },
  authorizedSourceEpoch: 7,
  analysisStartSequence: 0,
  stateVersion: 1,
  noticeVersion: MERCHANT_AI_NOTICE.version,
  noticeDigest: MERCHANT_AI_NOTICE.digest,
  sourcePolicyId: 'google-business-profile-source-policy-v1',
  routingPolicyVersion: 1,
  processingRegion: 'global',
  providerDeploymentProfileVersion: 'private-beta-global-v1',
  redactionProfileFamily: 'gbp-review-global-v1',
}

function action<TInput>(isPending: boolean): Action<TInput, MerchantAiSnapshot> {
  return Object.assign(async (_input: TInput) => enabled, {
    isPending,
    error: null,
    isSuccess: false,
    data: null,
  })
}

function render(
  inFlight: Partial<Record<'enable' | 'change' | 'revoke', boolean>>,
  snapshot = enabled,
): string {
  const props: MerchantAiPropertyAuthorizationProps = {
    property: { id: PROPERTY_ID, name: 'Harbor & Pine', googleBindingState: 'active' },
    snapshot,
    notice: MERCHANT_AI_NOTICE,
    enable: action(inFlight.enable ?? false),
    change: action(inFlight.change ?? false),
    revoke: action(inFlight.revoke ?? false),
  }
  return renderToStaticMarkup(createElement(MerchantAiPropertyAuthorization, props))
}

/** The opening tag of the one element carrying `marker`. */
function openingTag(markup: string, marker: string): string {
  const at = markup.indexOf(marker)
  if (at === -1) throw new Error(`no element carries ${marker}`)
  return markup.slice(markup.lastIndexOf('<', at), markup.indexOf('>', at) + 1)
}

const acknowledgement = (markup: string) =>
  openingTag(markup, 'id="merchant-ai-acknowledgement"')
const turnOff = (markup: string) => {
  const at = markup.indexOf('>Turn off AI features</button>')
  if (at === -1) throw new Error('no Turn off AI features button')
  return markup.slice(markup.lastIndexOf('<button', at), at + 1)
}

describe('MerchantAiPropertyAuthorization pending state', () => {
  it('labels an enabled lapsed head as paused and keeps turning AI off available', () => {
    const markup = render(
      {},
      {
        ...enabled,
        noticeVersion: 'merchant-ai-notice-2026-09-15.v1',
        noticeDigest: '6c98ae3bb57b5b142afed1749a1b9f59be8d6ca7edaca3250e39055897289a9c',
      },
    )
    expect(markup).toContain('Paused — needs attention')
    expect(markup).not.toContain('>On</')
    expect(turnOff(markup)).not.toContain('disabled=""')
  })

  it('allows revocation but no acknowledgement while the current notice is collapsed', () => {
    const markup = render({})

    expect(acknowledgement(markup)).toContain('disabled=""')
    expect(turnOff(markup)).not.toContain('disabled=""')
  })

  it.each(['enable', 'change', 'revoke'] as const)(
    'locks the consent and turn-off controls while the route reports %s in flight',
    (command) => {
      const markup = render({ [command]: true })

      expect(acknowledgement(markup)).toContain('disabled=""')
      expect(turnOff(markup)).toContain('disabled=""')
    },
  )
})

it('shows drafting re-consent for the replaced notice and keeps a disabled property disabled', () => {
  const props: MerchantAiPropertyAuthorizationProps = {
    property: { id: PROPERTY_ID, name: 'Harbor & Pine', googleBindingState: 'active' },
    snapshot: {
      ...enabled,
      noticeVersion: 'merchant-ai-notice-2026-10-30.v1',
      noticeDigest: 'dadad7b81dbda360678fc57f7265b104c7311cbc213f877f32306c53b4852a5e',
    },
    notice: MERCHANT_AI_NOTICE,
    enable: action(false),
    change: action(false),
    revoke: action(false),
  }
  const markup = renderToStaticMarkup(
    createElement(MerchantAiPropertyAuthorization, props),
  )
  expect(markup).toContain(
    'Drafts may be prepared when a manager opens a review or asks for one.',
  )
  expect(markup).toContain('Save feature access')
  expect(acknowledgement(markup)).not.toContain('disabled=""')
  const disabled = renderToStaticMarkup(
    createElement(MerchantAiPropertyAuthorization, {
      ...props,
      snapshot: {
        ...enabled,
        state: 'disabled',
        capabilities: [],
        capabilityRuntimeProfileVersions: {},
      },
    }),
  )
  expect(disabled).toContain('Enable AI features')
  expect(disabled).not.toContain('Turn off AI features')
})
