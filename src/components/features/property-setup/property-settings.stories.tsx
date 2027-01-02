import { useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { withRole } from '../../../../.storybook/AuthedRouterDecorator'
import { PageHeader } from '#/components/layout/page-header'
import { PAGE_GUTTER, PageShell } from '#/components/layout/page-shell'
import { SectionNavLayout } from '#/components/ui/section-nav-layout'
import { PropertyGoogleSection } from '../../../contexts/property/profile/ui/settings/property-google-section'
import { PropertyProfileCard } from '#/contexts/property/profile/ui/property-profile-card'
import { WorkspaceSettingsNav } from '#/components/layout/workspace-settings-nav'
import { propertySettingsHeader } from '#/contexts/property/profile/ui/settings/property-settings-sections'
import { ReviewAnalysisProgressCard } from '../../../contexts/ai/replay/ui/review-analysis-progress-card'
import { PropertySetupStrip } from './property-setup-strip'
import type { PropertySetup } from '#/contexts/reporting/public-api'
import { propertyId as toPropertyId } from '#/shared/domain/ids'

const PROPERTY_ID = '10000000-0000-4000-8000-000000000101'

type ProfileAction = ComponentProps<typeof PropertyProfileCard>['updateProperty']
const saveProfileSpy = fn(async (_input: Parameters<ProfileAction>[0]) => undefined)
const saveProfile = Object.assign(saveProfileSpy, {
  isPending: false,
  error: null,
  isSuccess: false,
  data: null,
}) as unknown as ProfileAction

const property = {
  id: PROPERTY_ID,
  profileVersion: 8,
  sourceEpoch: 2,
  name: 'Harborline Suites',
  countryCode: 'BG',
  timezone: 'Europe/Sofia',
  address: '1 Seaside Boulevard, Varna',
}

const meta = {
  title: 'Property/Settings hub',
  decorators: [withRole('AccountAdmin')],
  parameters: { layout: 'padded' },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

/**
 * The hub's sections, on Google: the router answers the address the nav reads, so
 * the one `aria-current` row is the current section and wears the accent-muted fill.
 */
export const SectionNavigation: Story = {
  parameters: { layout: 'fullscreen' },
  decorators: [
    withRole('AccountAdmin', { at: `/properties/${PROPERTY_ID}/settings/google` }),
  ],
  render: () => (
    <main className={PAGE_GUTTER}>
      <PageShell tier="dashboard">
        <SectionNavLayout frame="inline">
          <WorkspaceSettingsNav property={property} propertyCount={2} />
        </SectionNavLayout>
      </PageShell>
    </main>
  ),
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation', {
      name: 'Settings navigation',
    })
    const labelOf = (link: HTMLElement) =>
      link.querySelector('[data-slot="section-nav-label"]')?.textContent
    const links = within(nav).getAllByRole('link')
    // A section names its scope where the same word means another one elsewhere.
    expect(
      links
        .filter((link) =>
          link.getAttribute('href')?.startsWith(`/properties/${PROPERTY_ID}/`),
        )
        .map(labelOf),
    ).toEqual([
      'Property details',
      'Google connection',
      'Replies',
      'AI features',
      'Private feedback target',
      'Archive or remove',
    ])
    expect(within(nav).getByRole('link', { name: 'Profile' })).toHaveAttribute(
      'href',
      '/settings/profile',
    )
    expect(
      within(nav).getByRole('link', { name: 'Team, all properties' }),
    ).toHaveAttribute('href', '/settings/members')
    expect(within(nav).getByRole('link', { name: /^AI features/ })).toHaveAttribute(
      'href',
      `/properties/${PROPERTY_ID}/settings/ai`,
    )
    // Exactly one row is the page the person is on, and it is Google.
    const current = links.filter((link) => link.getAttribute('aria-current') === 'page')
    expect(current.map(labelOf)).toEqual(['Google connection'])
  },
}

/** The list a phone opens: every settings page as one row under a heading. */
export const SettingsList: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  render: () => (
    <main className={PAGE_GUTTER}>
      <WorkspaceSettingsNav list property={property} propertyCount={2} />
    </main>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const nav = canvas.getByRole('navigation', { name: 'Settings navigation' })
    expect(
      within(nav)
        .getAllByRole('list')
        .map((list) => list.getAttribute('aria-labelledby'))
        .map((id) => canvasElement.ownerDocument.getElementById(id ?? '')?.textContent),
    ).toEqual(['This property', 'Only you', 'All properties'])
    const rows = within(nav).getAllByRole('listitem')
    expect(within(nav).getAllByRole('link')).toHaveLength(rows.length)
    for (const link of within(nav).getAllByRole('link')) {
      expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
      expect(link).not.toHaveAttribute('aria-current')
    }
    expect(canvas.queryByRole('link', { name: 'Back to app' })).toBeNull()
  },
}

export const EditableProfile: Story = {
  render: () => (
    <div className="max-w-2xl">
      <PropertyProfileCard property={property} canEdit updateProperty={saveProfile} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    saveProfileSpy.mockClear()
    const canvas = within(canvasElement)
    // Country and timezone read as names, never as codes or IANA ids.
    expect(canvas.getByRole('combobox', { name: 'Country' })).toHaveTextContent(
      'Bulgaria (BG)',
    )
    expect(canvas.getByRole('combobox', { name: 'Timezone' })).toHaveTextContent(
      /^Sofia \(UTC\+[23]\)$/,
    )
    const name = canvas.getByLabelText('Property name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Harborline Suites Varna')
    expect(canvas.getByText('1 Seaside Boulevard, Varna')).toBeVisible()

    await userEvent.click(canvas.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(saveProfileSpy).toHaveBeenCalledWith({
        data: {
          propertyId: PROPERTY_ID,
          name: 'Harborline Suites Varna',
          expectedProfile: { profileVersion: 8, sourceEpoch: 2, countryCode: 'BG' },
          countryCode: 'BG',
          timezone: 'Europe/Sofia',
        },
      }),
    )
  },
}

export const ReadOnlyProfile: Story = {
  render: () => (
    <div className="max-w-2xl">
      <PropertyProfileCard
        property={property}
        canEdit={false}
        updateProperty={saveProfile}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByLabelText('Property name')).toBeDisabled()
    expect(canvas.queryByRole('button', { name: 'Save changes' })).toBeNull()
  },
}

const linkedProperty = {
  id: PROPERTY_ID,
  lifecycleState: 'active',
  googleBindingState: 'active',
} as const

function checkLinkedProperty(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  expect(canvas.getByText('Linked')).toBeVisible()
  expect(canvas.queryByRole('link', { name: 'Disconnect…' })).toBeNull()
  return canvas
}

export const GoogleLinked: Story = {
  render: () => (
    <div className="max-w-2xl">
      <PropertyGoogleSection
        property={{
          ...linkedProperty,
          googleReviewDestination: { state: 'verified' },
        }}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = checkLinkedProperty(canvasElement)
    expect(canvas.getByRole('link', { name: 'Archive or remove' })).toHaveAttribute(
      'href',
      `/properties/${PROPERTY_ID}/settings/danger`,
    )
  },
}

export const GoogleRetryKeepsFocus: Story = {
  render: function Render() {
    const [retrying, setRetrying] = useState(false)
    return (
      <PropertyGoogleSection
        property={linkedProperty}
        googleIssue="unknown"
        retry={() => setRetrying(true)}
        retrying={retrying}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const retry = canvas.getByRole('button', { name: 'Try again' })
    retry.focus()
    await userEvent.keyboard('{Enter}')
    expect(canvas.getByRole('button', { name: 'Try again' })).toBe(retry)
    expect(retry).toHaveAttribute('aria-busy', 'true')
    expect(retry).toHaveFocus()
  },
}

/** Archived but still linked: the review link is held, and Restore brings it back. */
export const GoogleLinkedWhileArchived: Story = {
  render: () => (
    <div className="max-w-2xl">
      <PropertyGoogleSection
        property={{
          id: PROPERTY_ID,
          lifecycleState: 'archived',
          googleBindingState: 'active',
          googleReviewDestination: { state: 'awaiting_refresh' },
        }}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('link', { name: 'Relink with Google import' })).toBeNull()
    expect(canvas.getByRole('link', { name: 'Disconnect…' })).toHaveAttribute(
      'href',
      `/properties/${PROPERTY_ID}/settings/danger`,
    )
    expect(
      canvas.getByText(
        'On hold while this property is archived — restoring it brings the review link back',
      ),
    ).toBeVisible()
  },
}

export const ManagerGoogleProfile: Story = {
  decorators: [withRole('PropertyManager')],
  render: () => <PropertyGoogleSection property={linkedProperty} />,
  play: async ({ canvasElement }) => {
    const canvas = checkLinkedProperty(canvasElement)
    expect(canvas.queryByRole('link', { name: 'Archive or remove' })).toBeNull()
    expect(canvas.queryByRole('link', { name: 'Relink with Google import' })).toBeNull()
  },
}

export const GoogleDisconnected: Story = {
  render: () => (
    <div className="max-w-2xl">
      <PropertyGoogleSection
        property={{
          id: PROPERTY_ID,
          lifecycleState: 'active',
          googleBindingState: 'disconnected',
        }}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Disconnected')).toBeVisible()
    expect(canvas.getByRole('link', { name: 'Reconnect this property' })).toBeVisible()
    expect(canvas.queryByRole('link', { name: 'Archive or remove' })).toBeNull()
  },
}

export const AnalysisRunning: Story = {
  render: () => (
    <div className="max-w-2xl">
      <ReviewAnalysisProgressCard
        progress={{
          status: 'analysing',
          queued: 58,
          inProgress: 2,
          analysed: 30,
          notAnalysable: 6,
          verifiedThroughEpochMillis: null,
        }}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Analyzing')).toBeVisible()
    expect(canvas.getByRole('progressbar', { name: 'Reviews analyzed' })).toHaveAttribute(
      'aria-valuenow',
      '38',
    )
  },
}

export const AnalysisCaughtUp: Story = {
  render: () => (
    <div className="max-w-2xl">
      <ReviewAnalysisProgressCard
        progress={{
          status: 'caught_up',
          queued: 0,
          inProgress: 0,
          analysed: 96,
          notAnalysable: 4,
          verifiedThroughEpochMillis: Date.parse('2026-09-15T09:30:00.000Z'),
        }}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Up to date')).toBeVisible()
    expect(
      canvas.getByText(
        'Every review RepKey can analyze has been checked. Ratings without text have nothing to analyze.',
      ),
    ).toBeVisible()
    expect(canvas.queryByRole('progressbar')).not.toBeInTheDocument()
  },
}

const freshlyImported: PropertySetup = {
  propertyId: toPropertyId(PROPERTY_ID),
  attentionCount: 4,
  steps: [
    { key: 'google_linked', status: 'complete', asked: false, section: 'google' },
    { key: 'reviews_synced', status: 'waiting', asked: false, section: null },
    { key: 'reply_language', status: 'pending', asked: true, section: 'replies' },
    { key: 'ai_decision', status: 'pending', asked: true, section: 'ai' },
    { key: 'responsible_manager', status: 'pending', asked: true, section: 'people' },
    { key: 'reply_voice', status: 'complete', asked: false, section: 'replies' },
    { key: 'portal_published', status: 'pending', asked: false, section: 'portals' },
  ],
}

/** Presses the one line of Overview; its steps are inside. */
async function openSetupLine(canvasElement: HTMLElement, done: string) {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByText(`Finish setup · ${done} done`))
  return canvas
}

export const SetupStripAfterImport: Story = {
  render: () => <PropertySetupStrip propertyId={PROPERTY_ID} setup={freshlyImported} />,
  play: async ({ canvasElement }) => {
    const canvas = await openSetupLine(canvasElement, '2 of 7')
    expect(canvas.getByText('Reviews are syncing')).toBeVisible()
    expect(
      canvas.getByRole('link', { name: /choose a reply language/i }),
    ).toHaveAttribute('href', `/properties/${PROPERTY_ID}/settings/replies`)
    expect(
      canvas.getByRole('link', { name: /choose who gets review alerts/i }),
    ).toHaveAttribute('href', `/properties/${PROPERTY_ID}/people`)
    expect(canvas.getByRole('link', { name: /publish a portal/i })).toHaveAttribute(
      'href',
      `/properties/${PROPERTY_ID}/portals`,
    )
  },
}

export const SetupStripForAPropertyManager: Story = {
  decorators: [withRole('PropertyManager')],
  render: () => (
    <PropertySetupStrip
      propertyId={PROPERTY_ID}
      setup={{
        ...freshlyImported,
        attentionCount: 1,
        steps: freshlyImported.steps.map((step) =>
          step.key === 'ai_decision'
            ? { ...step, status: 'needs_admin' }
            : step.key === 'reviews_synced'
              ? { ...step, status: 'complete' }
              : step.status === 'pending'
                ? { ...step, status: 'complete' }
                : step,
        ),
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = await openSetupLine(canvasElement, '6 of 7')
    expect(canvas.getByText('An account admin decides on AI')).toBeVisible()
    expect(canvas.queryByRole('link', { name: /decide on ai/i })).toBeNull()
  },
}

export const SetupStripHiddenWhenDone: Story = {
  render: () => (
    <div data-testid="strip-host">
      <PropertySetupStrip
        propertyId={PROPERTY_ID}
        setup={{
          ...freshlyImported,
          attentionCount: 0,
          steps: freshlyImported.steps.map((step) => ({
            ...step,
            status: step.key === 'ai_decision' ? 'deferred' : 'complete',
          })),
        }}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    expect(within(canvasElement).getByTestId('strip-host')).toBeEmptyDOMElement()
  },
}

/**
 * The Google rating goal step: an eighth that counts, opens the wizard on the
 * Goals page (`?start=rating-goal`), and has "Not now".
 */
const withRatingGoal: PropertySetup = {
  ...freshlyImported,
  attentionCount: 5,
  steps: [
    ...freshlyImported.steps,
    { key: 'rating_goal', status: 'pending', asked: false, section: 'goals' },
  ],
}
const chooseNotNow = fn()

export const SetupStripWithRatingGoal: Story = {
  render: () => (
    <PropertySetupStrip
      propertyId={PROPERTY_ID}
      setup={withRatingGoal}
      ratingGoalNotNow={{ choose: chooseNotNow, pending: false }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = await openSetupLine(canvasElement, '2 of 8')
    expect(
      canvas.getByRole('link', { name: /set a google rating goal/i }),
    ).toHaveAttribute('href', `/properties/${PROPERTY_ID}/goals?start=rating-goal`)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Not now: Set a Google rating goal' }),
    )
    expect(chooseNotNow).toHaveBeenCalledOnce()
  },
}

/** After "Not now" the step counts as decided and is no longer listed. */
export const SetupStripRatingGoalNotNow: Story = {
  render: () => (
    <PropertySetupStrip
      propertyId={PROPERTY_ID}
      setup={{
        ...withRatingGoal,
        steps: withRatingGoal.steps.map((step) =>
          step.key === 'rating_goal' ? { ...step, status: 'deferred' } : step,
        ),
      }}
      ratingGoalNotNow={{ choose: fn(), pending: false }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = await openSetupLine(canvasElement, '3 of 8')
    expect(canvas.queryByRole('link', { name: /set a google rating goal/i })).toBeNull()
    expect(canvas.queryByRole('button', { name: /not now/i })).toBeNull()
  },
}

/** On a settings page: the one step finished there, and the way to the others. */
export const SetupBoxOnReplies: Story = {
  render: () => (
    <PropertySetupStrip
      propertyId={PROPERTY_ID}
      setup={withRatingGoal}
      section="replies"
    />
  ),
  play: ({ canvasElement }) => {
    const box = within(
      within(canvasElement).getByRole('region', {
        name: 'Finish setting up this property',
      }),
    )
    expect(box.getByText('2 of 8 done')).toBeVisible()
    expect(box.getByText('Choose a reply language')).toBeVisible()
    // The step is finished on this page, so only the way to the others is a link.
    expect(box.getAllByRole('link')).toHaveLength(1)
    expect(box.getByRole('link', { name: 'See all 6 open steps' })).toHaveAttribute(
      'href',
      `/properties/${PROPERTY_ID}/setup`,
    )
    expect(box.queryByText(/AI|alerts|portal|goal|syncing/i)).toBeNull()
  },
}

/** No open step is finished on Property details, so the page says nothing about setup. */
export const SetupBoxOnProfile: Story = {
  render: () => (
    <div data-testid="strip-host">
      <PropertySetupStrip
        propertyId={PROPERTY_ID}
        setup={withRatingGoal}
        section="profile"
      />
    </div>
  ),
  play: SetupStripHiddenWhenDone.play!,
}

/** A manager sees the two steps only an account admin finishes, as facts and not as tasks. */
export const SetupBoxForAPropertyManager: Story = {
  decorators: [withRole('PropertyManager')],
  render: () => {
    const setup: PropertySetup = {
      ...withRatingGoal,
      steps: withRatingGoal.steps.map((step) =>
        step.key === 'google_linked' || step.key === 'ai_decision'
          ? { ...step, status: 'needs_admin' }
          : step,
      ),
    }
    return (
      <div className="space-y-6">
        <PropertySetupStrip propertyId={PROPERTY_ID} setup={setup} section="google" />
        <PropertySetupStrip propertyId={PROPERTY_ID} setup={setup} section="ai" />
      </div>
    )
  },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const step = canvas.getByText(/^Link the Google Business Profile/)
    expect(step).toHaveTextContent(
      'Link the Google Business Profile · Needs an account admin',
    )
    const [done] = canvas.getAllByText('1 of 8 done')
    expect(getComputedStyle(step).color).toBe(getComputedStyle(done!).color)
    // This step's own name already says who decides.
    expect(canvas.getByText(/decides on AI/)).toHaveTextContent(
      /^An account admin decides on AI$/,
    )
  },
}

/** Google sync is paused with the property: nobody finishes that, so no box asks for it. */
export const SetupBoxWhileGoogleIsPaused: Story = {
  render: () => (
    <div data-testid="strip-host">
      <PropertySetupStrip
        propertyId={PROPERTY_ID}
        setup={{
          ...withRatingGoal,
          steps: withRatingGoal.steps.map((step) =>
            step.key === 'google_linked'
              ? { ...step, status: 'waiting', googleIssue: 'paused' }
              : step,
          ),
        }}
        section="google"
      />
    </div>
  ),
  play: SetupStripHiddenWhenDone.play!,
}

export const ProfileResetRestoresTheSavedName: Story = {
  render: () => (
    <div className="max-w-2xl">
      <PropertyProfileCard property={property} canEdit updateProperty={saveProfile} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('button', { name: 'Reset' })).toBeNull()
    const name = canvas.getByLabelText('Property name')
    await userEvent.type(name, ' Varna')
    await userEvent.click(await canvas.findByRole('button', { name: 'Reset' }))
    expect(name).toHaveValue('Harborline Suites')
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: 'Reset' })).toBeNull(),
    )
  },
}

/**
 * The header names the section that is open, as an account settings page does: its title
 * and the end of its breadcrumb are the section, under "Settings", which links back to the
 * hub. The page has one h1, and the section's cards are h2s beneath it.
 */
export const HeaderNamesTheSection: Story = {
  render: () => {
    const header = propertySettingsHeader({
      propertyId: PROPERTY_ID,
      propertyName: property.name,
      active: 'google',
    })
    return (
      <div className="max-w-3xl space-y-6">
        <PageHeader title={header.title} breadcrumbs={header.breadcrumbs} />
        <PropertyGoogleSection property={linkedProperty} />
      </div>
    )
  },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(
      canvas.getByRole('heading', { level: 1, name: 'Google connection' }),
    ).toBeVisible()
    // The place above the section is named as the sidebar names it.
    expect(canvas.getByRole('link', { name: 'Property settings' })).toHaveAttribute(
      'href',
      `/properties/${PROPERTY_ID}/settings`,
    )
    expect(
      canvas.getByText('Google connection', { selector: '[aria-current="page"]' }),
    ).toBeVisible()
    expect(
      canvas.getByRole('heading', { level: 2, name: 'Google Business Profile' }),
    ).toBeVisible()
  },
}

export const HeaderNamesTheSectionLight: Story = {
  ...HeaderNamesTheSection,
  parameters: { theme: 'light' },
}
