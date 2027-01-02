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

async function renderSetup(
  permissions: Permission[],
  changes: Partial<Record<PropertySetupStep['key'], PropertySetupStep['status']>> = {},
  googleIssue?: PropertySetupStep['googleIssue'],
  lifecycleState = googleIssue === 'paused' ? 'suspended' : 'active',
) {
  const { provide, queryClient, context } = await createRouteHarness({
    role: permissions.includes('invitation.create') ? 'AccountAdmin' : 'PropertyManager',
    capabilities: {
      allowed: [
        'inbox.use',
        'identity.invite',
        'staff.accounts',
        'property.publish_reply',
        'portal.read',
      ],
      refused: [],
    },
    authz: { effectivePermissions: permissions, scopeByPermission: {} },
  })
  const property = {
    id: 'a',
    name: 'Harbor',
    lifecycleState,
  }
  queryClient.setQueryData([...propertyQuery('a').queryKey], { property })
  queryClient.setQueryData([...propertiesQuery.queryKey], {
    properties: [
      property,
      { id: 'b', name: 'Bayside', lifecycleState: 'suspended' },
      { id: 'c', name: 'Archived', lifecycleState: 'archived' },
      { id: 'd', name: 'Disconnected', lifecycleState: 'disconnected' },
      { id: 'e', name: 'Purged', lifecycleState: 'purged' },
    ],
  })
  queryClient.setQueryData([...propertySetupQuery('a').queryKey], {
    propertyId: 'a',
    steps: finished.map((step) => ({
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
    expect(manager).toContain('href="/properties/a/people"')
    expect(manager).toMatch(/review alerts/i)
    expect(manager).not.toContain('Invite teammates')
    expect(await renderSetup(['property.read'], pending)).not.toContain(
      'href="/properties/a/people"',
    )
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
