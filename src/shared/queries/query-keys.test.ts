import { describe, expect, it } from 'vitest'
import { hashKey } from '@tanstack/react-query'
import * as unscopedQueryKeys from './query-keys'
import {
  dashboardKeys,
  goalKeys,
  platformKeys,
  portalKeys,
  propertyKeys,
  createKeys,
} from './query-keys'

const { identityKeys, integrationKeys, staffSelfKeys } = createKeys({
  userId: 'user-1',
  organizationId: 'org-1',
})
const { createKeys: _, ...remainingKeys } = unscopedQueryKeys
const queryKeys = {
  ...remainingKeys,
  ...createKeys({ userId: 'user-1', organizationId: 'org-1' }),
}

describe('query key uniqueness', () => {
  it('keeps unscoped factories limited to the remaining feature groups', () => {
    expect(Object.keys(remainingKeys).sort()).toEqual([
      'aiKeys',
      'dashboardKeys',
      'goalKeys',
      'guestKeys',
      'inboxKeys',
      'platformKeys',
      'portalKeys',
      'propertyKeys',
      'reviewKeys',
      'staffKeys',
    ])
  })

  it('gives every factory a distinct root', () => {
    const roots = Object.values(queryKeys).map((factory) => hashKey(factory.all))
    expect(new Set(roots).size).toBe(roots.length)
  })

  it('gives every factory member a distinct cache key path', () => {
    const paths = new Map<string, string>()
    // Shared probe values expose collisions even when parameter names differ.
    const args = Array.from({ length: 6 }, () => 'probe')
    for (const [factoryName, factory] of Object.entries(queryKeys)) {
      for (const [memberName, member] of Object.entries(factory)) {
        const key =
          typeof member === 'function' ? Reflect.apply(member, undefined, args) : member
        const path = hashKey(key)
        const name = `${factoryName}.${memberName}`
        expect(paths.get(path), `${name} shares ${path}`).toBeUndefined()
        paths.set(path, name)
      }
    }
  })
})

describe('identity query keys', () => {
  it('keeps the organization AI overview beside, not inside, per-property consent snapshots', () => {
    expect(identityKeys.merchantAiOverview()).toEqual([
      'identity',
      'user-1',
      'org-1',
      'merchant-ai-overview',
    ])
    expect(identityKeys.merchantAiAuthorization('property-1').slice(0, -1)).not.toEqual(
      identityKeys.merchantAiOverview(),
    )
  })

  it('keeps personal and organization invitation response shapes disjoint', () => {
    const personal = identityKeys.userInvitations()
    const organization = identityKeys.organizationInvitations()

    expect(personal).not.toEqual(organization)
    expect(personal.slice(0, -1)).toEqual(identityKeys.invitations())
    expect(organization.slice(0, -1)).toEqual(identityKeys.invitations())
  })
})

describe('member property access query key', () => {
  it('nests the Property access grants under the member list, so a members invalidation refreshes them', () => {
    expect(identityKeys.memberPropertyAccess()).toEqual([
      'identity',
      'user-1',
      'org-1',
      'members',
      'property-access',
    ])
    expect(identityKeys.memberPropertyAccess().slice(0, -1)).toEqual(
      identityKeys.members(),
    )
  })
})

describe('property setup query keys', () => {
  it('nests one Property setup under its detail and the summaries under the list', () => {
    expect(propertyKeys.setup('property-1')).toEqual([
      'properties',
      'detail',
      'property-1',
      'setup',
    ])
    expect(propertyKeys.setup('property-1').slice(0, -1)).toEqual(
      propertyKeys.detail('property-1'),
    )
    expect(propertyKeys.setupSummaries()).toEqual([
      'properties',
      'list',
      'setup-summaries',
    ])
    expect(propertyKeys.setupSummaries().slice(0, -1)).toEqual(propertyKeys.list())
  })
})

describe('volatile provider query keys', () => {
  it('isolates imported provider content by view epoch and lease', () => {
    expect(integrationKeys.googleImportAccounts('org-1', 'connection-1', 4)).toEqual([
      'integrations',
      'user-1',
      'org-1',
      'google-import-content',
      'org-1',
      'connection-1',
      'accounts',
      4,
    ])
    expect(
      integrationKeys.googleImportCandidates('org-1', 'connection-1', 'account-1', 4),
    ).toEqual([
      'integrations',
      'user-1',
      'org-1',
      'google-import-content',
      'org-1',
      'connection-1',
      'candidates',
      'account-1',
      4,
    ])
    expect(
      integrationKeys.googleImportLease('org-1', 'connection-1', 'lease-1', 4),
    ).toEqual([
      'integrations',
      'user-1',
      'org-1',
      'google-import-content',
      'org-1',
      'connection-1',
      'lease',
      'lease-1',
      4,
    ])
  })

  it('isolates performance authorization leases by report and lease identity', () => {
    expect(
      dashboardKeys.googlePerformanceLease(
        'property-1',
        'last_30_days',
        'catalog-v1',
        3,
        'lease-1',
      ),
    ).toEqual([
      'dashboard',
      'google-performance',
      'property-1',
      'last_30_days',
      'catalog-v1',
      3,
      'authorization-lease',
      'lease-1',
    ])
  })
})

describe('dashboard query keys', () => {
  it('provides a real fleet prefix above range-specific cache entries', () => {
    expect(dashboardKeys.fleets()).toEqual(['dashboard', 'fleet'])
    expect(dashboardKeys.fleet()).toEqual(['dashboard', 'fleet', '30d'])
    expect(dashboardKeys.fleet('90d').slice(0, -1)).toEqual(dashboardKeys.fleets())
  })

  it('provides one prefix above every Property’s Overview reads', () => {
    expect(dashboardKeys.properties()).toEqual(['dashboard', 'property'])
    expect(dashboardKeys.property({ propertyId: 'property-1' }).slice(0, -1)).toEqual(
      dashboardKeys.properties(),
    )
  })
})

describe('goal query keys', () => {
  it("keeps a goal's own page under its Property's Portal goals, apart from another property (PG-21)", () => {
    expect(goalKeys.portalGoalRead('property-1', 'goal:goal-1')).toEqual([
      ...goalKeys.portalGoal('property-1'),
      'goal:goal-1',
    ])
    expect(goalKeys.portalGoalRead('property-2', 'goal:goal-1')).not.toEqual(
      goalKeys.portalGoalRead('property-1', 'goal:goal-1'),
    )
  })

  it('keeps every read of a Property Google rating goal under one key of that Property', () => {
    const family = goalKeys.ratingGoal('property-1')

    expect(family).toEqual(['goals', 'rating-goal', 'property-1'])
    for (const read of ['card', 'detail', 'setup', 'history'] as const) {
      expect(goalKeys.ratingGoalRead('property-1', read)).toEqual([...family, read])
    }
    expect(goalKeys.ratingGoalRead('property-2', 'card')).not.toEqual(
      goalKeys.ratingGoalRead('property-1', 'card'),
    )
  })

  it('keeps the portals overview in the property subtree, apart from the plain list', () => {
    expect(portalKeys.overview('property-1')).toEqual([
      'portals',
      'property',
      'property-1',
      'overview',
    ])
    expect(portalKeys.overview('property-1')).not.toEqual(portalKeys.list('property-1'))
  })

  it('keeps the page of one version under that version, so a restore refreshes it with the rest', () => {
    const key = portalKeys.versionPreview('portal-1', 4)

    expect(key.slice(0, -1)).toEqual(portalKeys.version('portal-1', 4))
    expect(key).not.toEqual(portalKeys.version('portal-1', 4))
    expect(key).not.toEqual(portalKeys.versionPreview('portal-1', 3))
  })

  it('keeps the New portal options in the property subtree, so a Property edit refreshes them', () => {
    expect(portalKeys.creationOptions('property-1')).toEqual([
      'portals',
      'property',
      'property-1',
      'creation-options',
    ])
  })

  it('keeps each window of the overview results in its own read, under the property', () => {
    expect(portalKeys.resultsOverviewRoot('property-1')).toEqual([
      'portals',
      'property',
      'property-1',
      'results-overview',
    ])
    expect(portalKeys.resultsOverview('property-1', '30d', true)).toEqual([
      'portals',
      'property',
      'property-1',
      'results-overview',
      '30d',
      'compare',
    ])
    expect(portalKeys.resultsOverview('property-1', '30d', false)).not.toEqual(
      portalKeys.resultsOverview('property-1', '30d', true),
    )
    expect(portalKeys.resultsOverview('property-1', '7d', true)).not.toEqual(
      portalKeys.resultsOverview('property-1', '30d', true),
    )
  })

  it('keeps the Organization-wide overview and its results in their own subtree, apart from every Property', () => {
    expect(portalKeys.organizationOverview()).toEqual([
      'portals',
      'organization',
      'overview',
    ])
    expect(portalKeys.organizationResultsOverviewRoot()).toEqual([
      'portals',
      'organization',
      'results-overview',
    ])
    expect(portalKeys.organizationResultsOverview('30d', true)).toEqual([
      'portals',
      'organization',
      'results-overview',
      '30d',
      'compare',
    ])
    expect(portalKeys.organizationResultsOverview('30d', false)).not.toEqual(
      portalKeys.organizationResultsOverview('30d', true),
    )
    expect(portalKeys.organizationResultsOverview('7d', true)).not.toEqual(
      portalKeys.organizationResultsOverview('30d', true),
    )
    expect(portalKeys.organizationOverview().slice(0, 2)).not.toEqual(
      portalKeys.overview('property-1').slice(0, 2),
    )
  })

  it('keeps goal subject data in one property-scoped portal subtree', () => {
    expect(portalKeys.goalSubjects('property-1')).toEqual([
      'portals',
      'goal-subjects',
      'property-1',
    ])
    expect(portalKeys.goalSubjectNames('property-1')).toEqual([
      'portals',
      'goal-subjects',
      'property-1',
      'names',
    ])
  })
})

describe('portal language coverage query key', () => {
  it('descends from the Portal experience, so a Property-wide or Portal content write refreshes it', () => {
    const key = portalKeys.languageCoverage('property-1', 'portal-1')
    expect(key.slice(0, -1)).toEqual(portalKeys.experience('property-1', 'portal-1'))
    expect(key.slice(0, portalKeys.propertyExperience('property-1').length)).toEqual(
      portalKeys.propertyExperience('property-1'),
    )
  })

  it('is isolated per Portal', () => {
    expect(portalKeys.languageCoverage('property-1', 'portal-1')).not.toEqual(
      portalKeys.languageCoverage('property-1', 'portal-2'),
    )
  })
})

describe('portal preview query key', () => {
  it('descends from the publication history, which every working-copy write already refreshes', () => {
    const key = portalKeys.preview('portal-1', 'draft')
    expect(key.slice(0, portalKeys.publicationHistory('portal-1').length)).toEqual(
      portalKeys.publicationHistory('portal-1'),
    )
  })

  it('is isolated per Portal and per source', () => {
    expect(portalKeys.preview('portal-1', 'draft')).not.toEqual(
      portalKeys.preview('portal-1', 'live'),
    )
    expect(portalKeys.preview('portal-1', 'draft')).not.toEqual(
      portalKeys.preview('portal-2', 'draft'),
    )
  })
})

describe('portal preview copy query key', () => {
  it('is per language and outside every Portal, so no Portal write refreshes it', () => {
    expect(portalKeys.previewCopy('bg')).toEqual(['portals', 'preview-copy', 'bg'])
    expect(portalKeys.previewCopy('bg')).not.toEqual(portalKeys.previewCopy('en'))
  })
})

describe('portal analytics query keys', () => {
  it('isolates each period within a property-scoped portal analytics subtree', () => {
    expect(portalKeys.analytics('property-1', 'portal-1', '28d', 'previous')).toEqual([
      'portals',
      'property',
      'property-1',
      'portal',
      'portal-1',
      'analytics',
      '28d',
      'previous',
    ])
  })

  it('keeps a period read with its comparison apart from one without', () => {
    expect(portalKeys.analytics('property-1', 'portal-1', '28d', 'previous')).not.toEqual(
      portalKeys.analytics('property-1', 'portal-1', '28d', 'off'),
    )
  })
})

describe('platform operator console query keys', () => {
  it('holds the Organization list under its own root, apart from every tenant key', () => {
    expect(platformKeys.organizations()).toEqual(['platform', 'organizations'])
    expect(platformKeys.organizations().slice(0, -1)).toEqual(platformKeys.all)
    // The console reads across tenants: no Organization id, and no overlap
    // with the identity subtree a tenant switch tears down.
    expect(platformKeys.all).not.toEqual(identityKeys.all)
  })
})

describe('staff self cache identities', () => {
  it('refreshes the current user’s home and invalidates every version of one pass', () => {
    expect(staffSelfKeys.home()).toEqual(staffSelfKeys.home('user-1'))
    expect(staffSelfKeys.codeVersion('own', 2).slice(0, -1)).toEqual(
      staffSelfKeys.code('own'),
    )
  })

  it('separates people, owned participations, periods and daily rating cutoffs', () => {
    const keys = [
      staffSelfKeys.home('polly'),
      staffSelfKeys.home('alex'),
      staffSelfKeys.code('polly-participation'),
      staffSelfKeys.code('alex-participation'),
      staffSelfKeys.codeVersion('polly-participation', 1),
      staffSelfKeys.codeVersion('polly-participation', 2),
      staffSelfKeys.codeVersion('polly-participation', null),
      staffSelfKeys.results('polly-participation', 'week', '2026-11-01'),
      staffSelfKeys.results('polly-participation', 'month', '2026-11-01'),
      staffSelfKeys.results('polly-participation', 'week', '2026-11-02'),
      staffSelfKeys.colleagues('polly-participation', 'week'),
      staffSelfKeys.goals('polly-participation'),
    ].map((key) => JSON.stringify(key))
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.some((key) => key === JSON.stringify(portalKeys.list('property')))).toBe(
      false,
    )
  })
})
