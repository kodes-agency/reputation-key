import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PropertySetupStep } from '#/contexts/reporting/public-api'
import type { Permission } from '#/shared/domain/permissions'
import { createRouteHarness } from '#/routes/route-harness'
import {
  propertiesQuery,
  propertyQuery,
  propertySetupQuery,
} from '#/routes/-queries/route-queries'
import { GuidedSetup } from '../../-guided-setup'
import { Route } from './setup'

afterEach(() => {
  vi.restoreAllMocks()
})

const finished: PropertySetupStep[] = [
  { key: 'google_linked', status: 'complete', asked: false, section: 'google' },
  { key: 'reviews_synced', status: 'complete', asked: false, section: null },
  { key: 'reply_language', status: 'complete', asked: true, section: 'replies' },
  { key: 'ai_decision', status: 'deferred', asked: true, section: 'ai' },
  { key: 'responsible_manager', status: 'complete', asked: true, section: 'people' },
  { key: 'reply_voice', status: 'complete', asked: true, section: 'replies' },
  { key: 'portal_published', status: 'complete', asked: false, section: 'portals' },
]
const ratingGoal: PropertySetupStep = {
  key: 'rating_goal',
  status: 'complete',
  asked: false,
  section: 'goals',
}

const bayside = { id: 'b', name: 'Bayside', lifecycleState: 'suspended' }
const quayside = { id: 'f', name: 'Quayside', lifecycleState: 'active' }

/** Everything a guided task asks for. */
const everyTask: Permission[] = [
  'property.read',
  'property.update',
  'portal.read',
  'portal.create',
  'goal.create',
  'ai.manage',
  'reply_library.manage',
  'member.list',
  'invitation.create',
]

const harnessFor = (permissions: Permission[]) =>
  createRouteHarness({
    role: permissions.includes('invitation.create') ? 'AccountAdmin' : 'PropertyManager',
    capabilities: {
      allowed: [
        'inbox.use',
        'identity.invite',
        'staff.accounts',
        'property.publish_reply',
        'portal.read',
        'portal.write',
        'goal.use',
      ],
      refused: [],
    },
    authz: { effectivePermissions: permissions, scopeByPermission: {} },
  })

async function renderSetup(
  permissions: Permission[],
  changes: Partial<Record<PropertySetupStep['key'], PropertySetupStep['status']>> = {},
  googleIssue?: PropertySetupStep['googleIssue'],
  lifecycleState = googleIssue === 'paused' ? 'suspended' : 'active',
  {
    others = [
      bayside,
      { id: 'c', name: 'Archived', lifecycleState: 'archived' },
      { id: 'd', name: 'Disconnected', lifecycleState: 'disconnected' },
      { id: 'e', name: 'Purged', lifecycleState: 'purged' },
    ],
    extraSteps = [],
  }: {
    others?: { id: string; name: string; lifecycleState: string }[]
    extraSteps?: PropertySetupStep[]
  } = {},
) {
  const { provide, queryClient, context } = await harnessFor(permissions)
  const property = {
    id: 'a',
    name: 'Harbor',
    lifecycleState,
  }
  queryClient.setQueryData([...propertyQuery('a').queryKey], { property })
  queryClient.setQueryData([...propertiesQuery.queryKey], {
    properties: [property, ...others],
  })
  queryClient.setQueryData([...propertySetupQuery('a').queryKey], {
    propertyId: 'a',
    steps: [...finished, ...extraSteps].map((step) => ({
      ...step,
      status: changes[step.key] ?? step.status,
      ...(step.key === 'google_linked' && googleIssue ? { googleIssue } : {}),
    })),
  })
  vi.spyOn(Route, 'useRouteContext').mockReturnValue(context as never)
  vi.spyOn(Route, 'useParams').mockReturnValue({ propertyId: 'a' })
  const component = Route.options.component
  if (!component) throw new Error('Missing setup page')
  return renderToStaticMarkup(provide(createElement(component)))
}

/** What the page shows before the fold that holds the finished steps. */
function outsideDone(page: string) {
  const fold = page.indexOf('Done · ')
  expect(fold).toBeGreaterThan(-1)
  return page.slice(0, fold)
}

/** The opening tag of the control with this accessible name. */
function openingTag(page: string, name: string) {
  const [tag] = new RegExp(`<(?:a|button)[^>]*aria-label="${name}"[^>]*>`, 'u').exec(
    page,
  ) ?? [null]
  return tag
}

const startButton = (label: string) =>
  new RegExp(`<button[^>]*aria-label="Start ${label}"[^>]*>Start</button>`, 'u')
const allPropertiesRow = /<a[^>]*href="\/setup"[^>]*>All (\d+) properties/u

describe('Setup & guides', () => {
  it('lists only the other properties still in the workspace', async () => {
    const page = await renderSetup(['property.read'])

    expect(page).toContain('href="/properties/b/setup"')
    expect(page).not.toMatch(/href="\/properties\/[cde]\/setup"/u)
  })

  it('opens the review alerts step for a manager who may save them', async () => {
    const pending = { responsible_manager: 'pending' } as const
    const manager = await renderSetup(
      ['property.read', 'property.update', 'member.list'],
      pending,
    )
    expect(manager).toMatch(startButton('Choose who gets review alerts'))
    expect(manager).not.toContain('href="/properties/a/people"')
    expect(manager).not.toContain('Invite teammates')
    const reader = await renderSetup(['property.read'], pending)
    expect(reader).not.toMatch(startButton('Choose who gets review alerts'))
    expect(reader).not.toContain('href="/properties/a/people"')
  })

  it('shows the open steps before the fold of finished ones', async () => {
    const page = await renderSetup(['portal.read', 'property.update'], {
      reply_language: 'pending',
      portal_published: 'pending',
    })
    expect(outsideDone(page)).toContain('Left to do')
    expect(outsideDone(page)).toContain('href="/properties/a/settings/replies"')
  })

  it('names the one open step once and no finished step outside the fold', async () => {
    const page = await renderSetup(
      everyTask,
      { ai_decision: 'pending' },
      undefined,
      'active',
      { extraSteps: [ratingGoal] },
    )
    expect(page).toContain('Done · 7 of 8')
    expect(page.match(/>Decide on AI</gu)).toHaveLength(1)
    expect(page).not.toContain('Choose AI features')
    for (const finishedTask of [
      'Set a goal',
      'Check Google connection',
      'Choose who gets review alerts',
      'Set the reply voice',
    ])
      expect(outsideDone(page)).not.toContain(finishedTask)
    expect(page).toContain('More you can do')
    expect(page).toContain('Set up your team')
  })

  it('offers another portal only once one is published, and never as the large card', async () => {
    const permissions: Permission[] = ['portal.read', 'portal.create']
    const heroTitle = 'Give customers a page to rate their visit'
    const published = await renderSetup(permissions)
    expect(published).toContain('Set up a portal')
    expect(published).not.toContain(heroTitle)
    const unpublished = await renderSetup(permissions, { portal_published: 'pending' })
    expect(unpublished).not.toContain('Set up a portal')
    expect(unpublished).toContain('Publish a portal')
    expect(unpublished).not.toContain(heroTitle)
  })

  it('starts the portal guide from the open step for a manager who may create one', async () => {
    const page = await renderSetup(['portal.read', 'portal.create'], {
      portal_published: 'pending',
    })
    expect(page).toMatch(startButton('Publish a portal'))
    expect(page).not.toContain('href="/properties/a/portals"')
  })

  it('draws the action of an open step with a frame, as a button and as a link', async () => {
    const page = await renderSetup(
      ['property.read', 'property.update', 'member.list', 'portal.read'],
      {
        reply_language: 'pending',
        responsible_manager: 'pending',
        portal_published: 'pending',
      },
    )
    for (const name of [
      'Start Choose a reply language',
      'Start Choose who gets review alerts',
      'Open portals',
    ])
      expect(openingTag(page, name)).toContain('data-variant="outline"')
  })

  it('opens the guide for this property when a step is started', async () => {
    const { provide } = await harnessFor(['portal.read', 'portal.create'])
    const guide = renderToStaticMarkup(
      provide(
        createElement(GuidedSetup, {
          locations: [{ id: 'a', name: 'Harbor' }],
          current: true,
          viewerUserId: 'user-1',
          // Static markup takes no press, so the step is started while it renders.
          children: (_tasks, start) => {
            start('portal_published')?.()
            return 'Setup page'
          },
        }),
      ),
    )
    expect(guide).toContain('href="/properties/a/portals?new=true&amp;guided=true"')
    // The step is open beside a draft too, which a second portal would not publish.
    expect(guide).toContain(
      'Already started a portal? Open it under View existing portals and publish it.',
    )
    expect(guide).toContain('Back to setup')
    expect(guide).not.toContain('Setup page')
  })

  it('draws no heading for further tasks when there are none', async () => {
    expect(await renderSetup(['inbox.read'])).not.toContain('More you can do')
  })

  it('counts the active properties in the row that leads to all of them', async () => {
    const several = await renderSetup(['property.read'], {}, undefined, 'active', {
      others: [quayside, bayside],
    })
    expect(several.match(allPropertiesRow)?.[1]).toBe('2')
    expect(several).toContain('href="/properties/b/setup"')
    expect(several).toContain('href="/properties/f/setup"')
    const one = await renderSetup(['property.read'], {}, undefined, 'active', {
      others: [bayside],
    })
    expect(one).toContain('href="/properties/b/setup"')
    expect(one).not.toMatch(allPropertiesRow)
  })

  it('leads with manual replies for this property even with AI deferred and a portal outstanding', async () => {
    const page = await renderSetup(
      ['inbox.read', 'review.read', 'reply.manage', 'portal.read', 'property.update'],
      {
        portal_published: 'pending',
        reply_language: 'pending',
      },
    )
    expect(page).toContain('href="/properties/a/reviews?queue=reply"')
    expect(page).toMatch(/manually/i)
    expect(page).toContain('5 of 7')
    expect(page).toContain('href="/properties/a/settings/replies"')
    expect(page).toContain('href="/properties/a/portals"')
    expect(page).toContain('Open portals')
    expect(page.indexOf('/reviews?queue=reply')).toBeLessThan(
      page.indexOf('/settings/replies'),
    )
    expect(page.indexOf('/settings/replies')).toBeLessThan(page.indexOf('/portals'))
    expect(page).not.toContain('All set up')
  })

  it('keeps authorized invitation and Inbox links when setup is finished without counting either as a task', async () => {
    const page = await renderSetup([
      'inbox.read',
      'review.read',
      'reply.manage',
      'invitation.create',
      'member.list',
    ])
    expect(page).toContain('All set up')
    expect(page).toContain('7 of 7')
    expect(page).toContain('Deferred')
    expect(page).toContain('Review alerts')
    expect(page).not.toContain('Choose who gets review alerts')
    expect(page).toContain('href="/properties/a/reviews?queue=reply"')
    expect(page).toContain('href="/properties/a/people"')
    expect(page).toContain('Invite teammates')
    expect(page).toContain('Open Overview')
    expect(page).not.toMatch(/daily brief/iu)
    expect(page).not.toContain('href="/properties/a/portals"')
    expect(page).not.toContain('href="/properties/a/settings/ai"')
  })

  it('describes the sync pause on an archived property without calling it suspended', async () => {
    const page = await renderSetup(
      ['property.read'],
      { google_linked: 'waiting' },
      'paused',
      'archived',
    )
    expect(page).toContain('Google sync is paused')
    expect(page).not.toMatch(/suspended/i)
  })

  it.each(['paused', 'reauth_required'] as const)(
    'leaves Inbox reading available without promising publishing when Google is %s',
    async (issue) => {
      const page = await renderSetup(
        ['inbox.read', 'review.read', 'reply.manage', 'member.list', 'invitation.create'],
        { google_linked: issue === 'paused' ? 'waiting' : 'pending' },
        issue,
      )
      expect(page).toContain('href="/properties/a/reviews"')
      expect(page).not.toContain('Write your first reply')
      expect(page).not.toContain('All set up')
      expect(page).toContain('6 of 7')
      if (issue === 'paused') {
        expect(page).toContain('Google sync is paused')
        expect(page).not.toContain('Invite teammates')
      } else {
        expect(page).toContain('Reconnect the Google account')
        expect(page).toContain('href="/properties/a/settings/google"')
      }
    },
  )

  it('offers only staff invitations to a staff inviter and no invitation to a reader', async () => {
    const staff = await renderSetup(['staff.read', 'staff.invite'])
    expect(staff).toContain('Invite staff')
    expect(staff).toContain('href="/properties/a/people"')
    expect(staff).not.toContain('Invite teammates')
    const reader = await renderSetup(['inbox.read', 'member.list'])
    expect(reader).not.toContain('href="/properties/a/people"')
    expect(reader).not.toMatch(/write your first reply/i)
  })

  it('keeps a pending sync and an admin decision open without offering a restricted action', async () => {
    const page = await renderSetup(['inbox.read'], {
      reviews_synced: 'waiting',
      ai_decision: 'needs_admin',
    })
    expect(page).toContain('5 of 7')
    expect(page).not.toContain('All set up')
    expect(page).toContain('Reviews are syncing')
    expect(page).not.toContain('href="/properties/a/settings/ai"')
  })
})
