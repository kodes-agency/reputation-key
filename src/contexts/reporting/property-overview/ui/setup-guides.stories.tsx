// Setup & guides, for one property and across all of them, drawn with its real parts.
// The route adds the reads and the links of the steps.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { PageGutterDecorator } from '../../../../../.storybook/PageGutterDecorator'
import { propertySetupStepLabel } from '#/components/features/property-setup/property-setup-steps'
import { Button } from '#/components/ui/button'
import type {
  PropertySetupStepKey,
  PropertySetupStepStatus,
} from '#/contexts/reporting/public-api'
import { SetupGuides, type GuideTask } from './setup-guides'
import {
  SetupTasks,
  tasksBesideSteps,
  WorkspaceGuides,
  type SetupPath,
} from './setup-paths'

const TASKS: readonly SetupPath[] = [
  'portal',
  'goal',
  'ai',
  'style',
  'team',
  'alerts',
  'google',
]

const STEPS: readonly PropertySetupStepKey[] = [
  'google_linked',
  'reviews_synced',
  'reply_language',
  'ai_decision',
  'responsible_manager',
  'reply_voice',
  'portal_published',
  'rating_goal',
]

/** Every step, done unless `left` says otherwise. */
const stepsWith = (
  left: Partial<Record<PropertySetupStepKey, PropertySetupStepStatus>>,
): GuideTask[] =>
  STEPS.map((key) => {
    const step = {
      key,
      status: left[key] ?? ('complete' as const),
      asked: false,
      section: null,
    }
    const label = propertySetupStepLabel(step)
    return {
      ...step,
      label,
      action:
        step.status === 'pending' ? (
          <Button variant="outline" aria-label={`Start ${label}`}>
            Start
          </Button>
        ) : null,
    }
  })

const propertyPage = (
  tasks: readonly GuideTask[],
): Pick<React.ComponentProps<typeof SetupGuides>, 'tasks' | 'children'> => ({
  tasks,
  children: (
    <SetupTasks available={tasksBesideSteps(TASKS, tasks)} hero={false} start={fn()} />
  ),
})

const others = [
  { id: 'pine', name: 'Pine Lodge', progress: '5 of 8 done · Decide on AI' },
  { id: 'cafe', name: 'Harbor Café', progress: 'All set up' },
  {
    id: 'elmwood',
    name: 'Hotel Elmwood',
    progress: '3 of 8 done · Choose who gets review alerts',
  },
  { id: 'quayside', name: 'Quayside', progress: '7 of 8 done · Publish a portal' },
  { id: 'bayside', name: 'Bayside', progress: undefined },
]

const meta = {
  title: 'Property/Setup and guides',
  component: SetupGuides,
  parameters: { layout: 'fullscreen' },
  decorators: [PageGutterDecorator, AuthedRouterDecorator],
  args: {
    propertyId: 'harborline',
    name: 'Harborline Suites',
    inbox: 'reply',
    invitation: 'team',
    others,
    activeCount: 6,
    ...propertyPage(
      stepsWith({
        reviews_synced: 'waiting',
        reply_language: 'pending',
        ai_decision: 'needs_admin',
        responsible_manager: 'pending',
        portal_published: 'pending',
        rating_goal: 'deferred',
      }),
    ),
  },
} satisfies Meta<typeof SetupGuides>

export default meta
type Story = StoryObj<typeof meta>

const titleStyle = (title: HTMLElement) => {
  const { fontSize, fontWeight } = getComputedStyle(title)
  return { fontSize, fontWeight }
}

/** The steps that are left lead the page, so they weigh no less than what is optional. */
export const OpenSteps: Story = {
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getAllByRole('button', { name: /^Start / })).toHaveLength(3)
    expect(
      titleStyle(canvas.getByRole('heading', { name: 'Choose a reply language' })),
    ).toEqual(titleStyle(canvas.getByText('Set up your team')))
    expect(canvas.getByRole('link', { name: 'All 6 properties' })).toHaveAttribute(
      'href',
      '/setup',
    )
  },
}

/** Nothing is left: the finished steps are one press away. */
export const EverythingDone: Story = {
  args: propertyPage(stepsWith({ ai_decision: 'deferred' })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('heading', { name: 'All set up' })).toBeVisible()
    expect(canvas.queryByText('Left to do')).not.toBeInTheDocument()
    await userEvent.click(canvas.getByText('Done · 8 of 8'))
    expect(canvas.getByText('AI decision')).toBeVisible()
  },
}

export const OneProperty: Story = {
  args: {
    ...propertyPage(stepsWith({ ai_decision: 'pending' })),
    others: [],
    activeCount: 1,
  },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('button', { name: 'Start Decide on AI' })).toBeVisible()
    expect(canvas.queryByText('Other properties')).not.toBeInTheDocument()
  },
}

/** The same tasks for every property, led by the portal. */
export const AcrossProperties: Story = {
  render: () => (
    <WorkspaceGuides locations={others} importAllowed>
      <SetupTasks available={TASKS} hero start={fn()} />
    </WorkspaceGuides>
  ),
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('heading', { name: 'Give customers a page to rate their visit' }),
    ).toBeVisible()
    expect(canvas.getByRole('link', { name: /Hotel Elmwood/ })).toHaveAttribute(
      'href',
      '/properties/elmwood/setup',
    )
  },
}
