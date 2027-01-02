import { StaffPersonAccess } from './staff-person-access'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { StaffPersonGroup, StaffPersonTarget } from './staff-person-group'
import { StaffAccountRow } from './staff-account-row'
import { StaffColleagueSetting } from './staff-colleague-setting'
import { StaffPortalMeta } from './staff-portal-meta'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { StaffPersonSheet } from './staff-person-sheet'
import { StaffPersonResults } from './staff-person-results'
import { StaffPersonPortals } from './staff-person-portals'
import { StaffPersonEdit } from './staff-person-edit'
import { StaffGuestWording } from './staff-guest-wording'
import { StaffSourcePreview } from './staff-source-preview'
import { guestPageSummary, runStaffBatch } from './staff-bulk-actions'
import { StaffAccountsContext } from './staff-accounts-context'
import {
  StaffManagerStory,
  staffStoryResults,
  STAFF_STORY_MEMBERS,
} from '../../../../../../.storybook/staff-manager-fixtures'
import { avelaResults } from '#/components/features/portal/portal-overview/portal-overview-results-fixtures'
import { createKeys, portalKeys, staffKeys } from '#/shared/queries/query-keys'
import { createRouteQueryCache } from '#/components/layout/route-query-cache'
import type { Action } from '#/components/hooks/use-action'
const scope = { userId: 'manager', organizationId: 'org' }
vi.mock('#/shared/hooks/useTenantScope', () => ({ useTenantScope: () => scope }))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('#/shared/hooks/usePermissions', () => ({
  usePermissions: () => ({ can: () => true }),
}))
vi.mock('#/shared/hooks/useCapabilities', () => ({
  useCapabilities: () => ({ has: () => true }),
}))
const member = STAFF_STORY_MEMBERS[0]!
const action: Action<string> = Object.assign(async () => undefined, {
  isPending: false,
  error: null,
  isSuccess: false,
  data: null,
})
const accounts = {
  propertyId: 'prop-1',
  ready: true,
  members: [member],
  colleagueListEnabled: false,
  canInvite: true,
  canRemove: true,
  canSettings: false,
  openAdd: vi.fn(),
  refresh: async () => undefined,
}
function render(child: ReactNode, seed?: (client: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seed?.(client)
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(StaffAccountsContext, { value: accounts }, child),
    ),
  )
}
it('shows the four manager periods and six measures without staff coaching', () => {
  const html = render(
    createElement(StaffPersonResults, { member, propertyId: 'prop-1' }),
    (client) =>
      client.setQueryData(
        portalKeys.resultsOverview('prop-1', 'month', false),
        avelaResults(),
      ),
  )
  expect(html).toContain('Results')
  expect(html).toContain('Scans')
  expect(html).toContain('Private notes')
  expect(html).toContain('Opened Google')
  expect(html).toContain('Last scan')
})
it('starts inline email correction with the invited address', () => {
  const html = render(
    createElement(StaffPersonEdit, {
      kind: 'email',
      value: 'wrong@example.com',
      action,
      onCancel: vi.fn(),
    }),
  )
  expect(html).toContain('New email')
  expect(html).toContain('wrong@example.com')
  expect(html).toContain('Save changes')
})
it('omits Portal actions before setup has made a Portal and closes a removed person', () => {
  expect(
    render(
      createElement(StaffPersonPortals, {
        member: { ...member, portalId: null },
        move: action,
      }),
    ),
  ).not.toContain('View and print')
  expect(
    render(
      createElement(StaffPersonSheet, {
        participationId: 'removed-person',
        onClose: vi.fn(),
      }),
    ),
  ).toBe('')
})
it('drops cached manager names when the staff panel member read is refused', async () => {
  const client = new QueryClient({ queryCache: createRouteQueryCache() })
  const queryKey = createKeys(scope).identityKeys.members()
  client.setQueryData(queryKey, { members: [{ userId: 'one', name: 'Ana' }] })
  client.setQueryData(portalKeys.responsibleManagers(member.portalId!), {
    assignments: [{ userId: 'one' }],
  })
  const panel = createElement(StaffPersonPortals, { member, move: action })
  const page = createElement(StaffAccountsContext, { value: accounts }, panel)
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client }, page))
  expect(html).toContain('>Ana<')
  const read = client.getQueryCache().find({ queryKey })!
  const refusal = new ServerFunctionError('MemberError', 'Unavailable', 'forbidden', 403)
  await expect(
    read.fetch({ ...read.options, queryFn: () => Promise.reject(refusal) }),
  ).rejects.toBe(refusal)
  expect(client.getQueryData(queryKey)).toBeUndefined()
})
it('requires an account admin to write guest wording and gives admins the two fields', () => {
  const wording = {
    required: true,
    canWrite: false,
    locale: 'en' as const,
    title: 'Harbor',
    shortDescription: '',
  }
  const props = {
    wording,
    title: 'Harbor',
    shortDescription: '',
    setTitle: vi.fn(),
    setShortDescription: vi.fn(),
    busy: false,
  }
  const refused = render(createElement(StaffGuestWording, props))
  expect(refused).toContain('An account admin has to write')
  expect(refused).not.toContain('<input')
  const admin = render(
    createElement(StaffGuestWording, {
      ...props,
      wording: { ...wording, canWrite: true },
    }),
  )
  expect(admin).toContain('Title')
  expect(admin).toContain('Description')
  expect(admin).toContain('required')
})
it('shows omitted copy links before an Add is sent', () => {
  const html = render(
    createElement(StaffSourcePreview, {
      propertyId: 'prop-1',
      source: 'source',
      group: 'none',
      checkSource: vi.fn(),
    }),
    (client) =>
      client.setQueryData(staffKeys.source('prop-1', 'source', 'none'), {
        omittedLinks: [{ id: 'old', label: 'Old menu' }],
      }),
  )
  expect(html).toContain('The copy leaves out: Old menu')
})
it('continues a batch after one refusal and returns the name and reason', async () => {
  const seen: string[] = []
  const failures = await runStaffBatch(
    STAFF_STORY_MEMBERS.slice(0, 3),
    async (person) => {
      seen.push(person.displayName)
      if (person.displayName === 'Bob Smith')
        throw new ServerFunctionError(
          'PortalError',
          'End the running goal first.',
          'personal_portal_goal_locked',
          409,
        )
    },
  )
  expect(seen).toEqual(['Ana Jones', 'Bob Smith', 'Li May'])
  expect(failures).toEqual(['Bob Smith: End the running goal first.'])
})
it('keeps the story roster unique and renders an empty scene without opening a stale sheet', () => {
  expect(new Set(STAFF_STORY_MEMBERS.map((person) => person.participationId)).size).toBe(
    15,
  )
  expect(
    render(createElement(StaffManagerStory, { members: [], children: 'Empty' })),
  ).toBe('Empty')
})

it('shows the current group without offering a fake target or a forbidden setting', () => {
  expect(render(createElement(StaffPersonGroup, { member, move: action }))).toContain(
    'Group',
  )
  expect(render(createElement(StaffPersonTarget, { member }))).toBe('')
  expect(render(createElement(StaffColleagueSetting))).toBe('')
})
const NOW = new Date('2026-11-09T10:00:00Z')
/** The person's figures as they are counted at `NOW`. */
function figuresAfter(lastScanAt: string | null) {
  const [row] = staffStoryResults().portals
  const { scans } = row!.kpis
  return {
    ...row!,
    lastScanAt: lastScanAt ? new Date(lastScanAt) : null,
    kpis: {
      ...row!.kpis,
      scans: { ...scans, evidence: { ...scans.evidence, computedAt: NOW } },
    },
  }
}
function renderRow(lastScanAt: string | null) {
  return render(
    createElement(StaffAccountRow, {
      member,
      figures: figuresAfter(lastScanAt),
      zone: 'Europe/Sofia',
      now: NOW,
      selectable: false,
      selected: false,
      onSelect: vi.fn(),
      onOpen: vi.fn(),
    }),
  )
}
it('makes a single row keyboard reachable without a bulk checkbox', () => {
  const html = renderRow(null)
  expect(html).toContain('Ana Jones')
  expect(html).toContain('row-name')
  expect(html).not.toContain('role="checkbox"')
})

const QUIET = [
  ['no scan for 58 days', '2026-09-12T10:00:00Z', 'No scans for 58 days'],
  ['never a scan', null, 'No scans yet'],
] as const
it.each(QUIET)(
  'says once that a person has gone quiet: %s',
  (_name, lastScanAt, words) => {
    const html = renderRow(lastScanAt)
    expect(html).toContain(words)
    expect(html).not.toContain('Last scan')
  },
)
it.each(QUIET)(
  'says it in the same words in the Portals list and the person sheet: %s',
  (_name, lastScanAt, words) => {
    const seed = (client: QueryClient) =>
      client.setQueryData(portalKeys.resultsOverview('prop-1', 'month', false), {
        ...staffStoryResults(),
        portals: [figuresAfter(lastScanAt)],
      })
    for (const place of [
      createElement(StaffPortalMeta, { portalId: member.portalId! }),
      createElement(StaffPersonResults, { member, propertyId: 'prop-1' }),
    ])
      expect(render(place, seed)).toContain(words)
  },
)
it('says when a person who is not quiet was last scanned', () => {
  const html = renderRow('2026-11-08T10:00:00Z')
  // The card reads as a sentence; under the table's column head the word stands alone.
  expect(html).toContain('>Last scan yesterday<')
  expect(html).toContain('>Yesterday<')
  expect(html).not.toContain('No scans')
})

it('keeps access repairs out of a signed-in person’s sheet', () => {
  const html = render(
    createElement(StaffPersonAccess, {
      member,
      onChangeEmail: vi.fn(),
      onBusyChange: vi.fn(),
    }),
  )
  expect(html).not.toContain('Change email')
  expect(html).not.toContain('Resend invitation')
})

it.each([
  [
    'everyone live',
    { live: 3, paused: 0, notLive: [], failures: [], skipped: 0 },
    ['3 customer pages updated.'],
  ],
  [
    'one live',
    { live: 1, paused: 0, notLive: [], failures: [], skipped: 0 },
    ['1 customer page updated.'],
  ],
  [
    'some failed, and it still counts the ones that went live',
    { live: 3, paused: 0, notLive: [], failures: ['Ana: refused'], skipped: 0 },
    ['Ana: refused', '3 customer pages updated.'],
  ],
  [
    'nobody got through',
    { live: 0, paused: 0, notLive: [], failures: ['Ana: refused'], skipped: 0 },
    ['Ana: refused'],
  ],
  [
    'paused, which is not live',
    { live: 1, paused: 2, notLive: [], failures: [], skipped: 0 },
    ['1 customer page updated.', '2 paused; their new page shows when they’re back.'],
  ],
  [
    'saved but refused publishing',
    {
      live: 0,
      paused: 0,
      notLive: ['Ana: saved, but not live yet.'],
      failures: [],
      skipped: 0,
    },
    ['Ana: saved, but not live yet.'],
  ],
  [
    'unfinished setup',
    { live: 1, paused: 0, notLive: [], failures: [], skipped: 2 },
    [
      '1 customer page updated.',
      '2 have unfinished setup; their customer pages were skipped.',
    ],
  ],
])('says what really happened to the customer pages: %s', (_name, input, expected) => {
  expect(guestPageSummary(input)).toEqual(expected)
})
