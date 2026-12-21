import { describe, expect, it, vi } from 'vitest'
import { REPLY_SELECTION_EXPIRED_SUBJECT } from './reply-local-selection-retention'
import {
  REPLY_LIBRARY_RETIREMENT_MAX_PAGES,
  REPLY_LIBRARY_RETIREMENT_PAGE_SIZE,
  REPLY_LIBRARY_RETIREMENT_SUBJECT,
  assertReplyLibraryRetirementBinding,
  preflightReplyLibraryRetirement,
  replyLibraryRetirementSubject,
  type ReplyLibraryRetirementApproval,
} from './reply-library-retirement-approval'

// Every value here is synthetic. No real release, decision or owner is named.
const APPROVED: ReplyLibraryRetirementApproval = {
  operation: 'reply_library.retire_legacy_links',
  version: 1,
  targetEnvironment: 'synthetic-env',
  journalHead: '0174_synthetic_head',
  releaseRef: 'synthetic-release-1',
  decisionRef: 'synthetic-decision-1',
  trialRef: 'synthetic-trial-1',
  backupVerificationRef: 'synthetic-backup-1',
  isolatedRestoreRef: 'synthetic-restore-1',
  replayCheckRef: 'synthetic-replay-1',
  writerDrainRef: 'synthetic-drain-1',
  scope: { kind: 'all' },
  limits: { pageSize: 100, maxPages: 100 },
}

const RECOVERY_RUN = '00000000-0000-4000-8000-00000000000a'
const REFERENCES = [
  'releaseRef',
  'decisionRef',
  'trialRef',
  'backupVerificationRef',
  'isolatedRestoreRef',
  'replayCheckRef',
  'writerDrainRef',
] as const

function effects() {
  return { retireLegacyLibraryLinks: vi.fn(async () => 'changed' as const) }
}

function scheduled(overrides: Record<string, unknown> = {}) {
  return {
    trigger: 'scheduled' as const,
    environment: 'synthetic-env',
    journalHead: '0174_synthetic_head',
    revalidate: vi.fn(async () => true),
    ...overrides,
  }
}

function restore(overrides: Record<string, unknown> = {}) {
  return {
    trigger: 'restore' as const,
    recoveryRunId: RECOVERY_RUN,
    journalHead: '0174_synthetic_head',
    revalidate: vi.fn(async () => true),
    ...overrides,
  }
}

function preflight(overrides: Record<string, unknown> = {}) {
  return preflightReplyLibraryRetirement({
    approved: APPROVED,
    binding: { ...APPROVED, scope: { kind: 'all' }, limits: { ...APPROVED.limits } },
    admission: scheduled(),
    effects: effects(),
    ...overrides,
  })
}

const refusal = (result: ReturnType<typeof preflight>) =>
  result.ok ? 'admitted' : result.code

describe('reply library retirement approval preflight', () => {
  it('admits a complete synthetic package whose binding matches the fixed approval', () => {
    const fx = effects()
    const admission = scheduled()
    const result = preflight({ admission, effects: fx })
    expect(result).toMatchObject({
      ok: true,
      trigger: 'scheduled',
      scope: { kind: 'all' },
      limits: { pageSize: 100, maxPages: 100 },
    })
    expect(fx.retireLegacyLibraryLinks).not.toHaveBeenCalled()
    expect(admission.revalidate).not.toHaveBeenCalled()
  })

  it('admits a restore under the approved head without comparing the original target', () => {
    const result = preflight({ admission: restore() })
    expect(result).toMatchObject({ ok: true, trigger: 'restore' })
  })

  it('caps limits at 100 IDs per page and 100 pages per run', () => {
    expect(REPLY_LIBRARY_RETIREMENT_PAGE_SIZE).toBe(100)
    expect(REPLY_LIBRARY_RETIREMENT_MAX_PAGES).toBe(100)
    for (const limits of [
      { pageSize: 101, maxPages: 1 },
      { pageSize: 1, maxPages: 101 },
      { pageSize: 0, maxPages: 1 },
      { pageSize: 1.5, maxPages: 1 },
    ]) {
      const approved = { ...APPROVED, limits }
      expect(refusal(preflight({ approved, binding: approved }))).toBe(
        'retirement_unapproved',
      )
    }
  })

  it('refuses a missing approval, whatever the binding says', () => {
    for (const approved of [null, undefined, {}, 'approved', true]) {
      expect(refusal(preflight({ approved }))).toBe('retirement_unapproved')
    }
  })

  it('refuses an approval missing any reference, or carrying an unsafe one', () => {
    for (const key of REFERENCES) {
      for (const value of [undefined, '', ' ', 'has space', 'x'.repeat(201), 7]) {
        const approved = { ...APPROVED, [key]: value }
        expect(refusal(preflight({ approved, binding: approved })), key).toBe(
          'retirement_unapproved',
        )
      }
    }
  })

  it('refuses another operation, version, head or environment shape', () => {
    for (const patch of [
      { operation: 'reply_selection.expired' },
      { version: 2 },
      { journalHead: 'latest' },
      { targetEnvironment: 'Production!' },
      { extra: 'field' },
    ]) {
      const approved = { ...APPROVED, ...patch }
      expect(refusal(preflight({ approved, binding: approved }))).toBe(
        'retirement_unapproved',
      )
    }
  })

  it('accepts only a sorted, unique, bounded organization scope', () => {
    const ok = {
      ...APPROVED,
      scope: { kind: 'organizations', organizationIds: ['a', 'b'] },
    }
    expect(refusal(preflight({ approved: ok, binding: ok }))).toBe('admitted')
    for (const organizationIds of [
      [],
      ['b', 'a'],
      ['a', 'a'],
      [''],
      Array.from({ length: 101 }, (_, i) => `org-${String(i).padStart(3, '0')}`),
    ]) {
      const approved = { ...APPROVED, scope: { kind: 'organizations', organizationIds } }
      expect(refusal(preflight({ approved, binding: approved }))).toBe(
        'retirement_unapproved',
      )
    }
    const unknown = { ...APPROVED, scope: { kind: 'property' } }
    expect(refusal(preflight({ approved: unknown, binding: unknown }))).toBe(
      'retirement_unapproved',
    )
  })

  it('refuses a missing binding or one that differs from the approval in any field', () => {
    expect(refusal(preflight({ binding: undefined }))).toBe('retirement_binding_mismatch')
    expect(refusal(preflight({ binding: null }))).toBe('retirement_binding_mismatch')
    for (const key of [...REFERENCES, 'targetEnvironment', 'journalHead'] as const) {
      expect(
        refusal(preflight({ binding: { ...APPROVED, [key]: `${APPROVED[key]}-other` } })),
        key,
      ).toBe('retirement_binding_mismatch')
    }
    expect(
      refusal(
        preflight({ binding: { ...APPROVED, limits: { pageSize: 50, maxPages: 100 } } }),
      ),
    ).toBe('retirement_binding_mismatch')
    expect(
      refusal(
        preflight({
          binding: {
            ...APPROVED,
            scope: { kind: 'organizations', organizationIds: ['a'] },
          },
        }),
      ),
    ).toBe('retirement_binding_mismatch')
  })

  it('refuses an operator enqueue, an unknown trigger and an admission without a guard', () => {
    expect(refusal(preflight({ admission: { trigger: 'operator' } }))).toBe(
      'retirement_unadmitted',
    )
    expect(refusal(preflight({ admission: scheduled({ trigger: 'trial' }) }))).toBe(
      'retirement_unadmitted',
    )
    expect(refusal(preflight({ admission: null }))).toBe('retirement_unadmitted')
    expect(refusal(preflight({ admission: scheduled({ revalidate: undefined }) }))).toBe(
      'retirement_unadmitted',
    )
    expect(refusal(preflight({ admission: restore({ recoveryRunId: 'run-1' }) }))).toBe(
      'retirement_unadmitted',
    )
  })

  it('refuses a scheduled run for another target or head, and a restore at another head', () => {
    expect(
      refusal(preflight({ admission: scheduled({ environment: 'other-env' }) })),
    ).toBe('retirement_target_mismatch')
    expect(
      refusal(preflight({ admission: scheduled({ journalHead: '0175_later_head' }) })),
    ).toBe('retirement_target_mismatch')
    expect(
      refusal(preflight({ admission: restore({ journalHead: '0173_earlier_head' }) })),
    ).toBe('retirement_target_mismatch')
  })

  it('refuses a missing or invalid writer', () => {
    for (const fx of [null, undefined, {}, { retireLegacyLibraryLinks: 'yes' }]) {
      expect(refusal(preflight({ effects: fx }))).toBe('retirement_unwired')
    }
  })

  it('checks approval before binding, admission, target and writer', () => {
    expect(
      refusal(
        preflight({ approved: null, binding: null, admission: null, effects: null }),
      ),
    ).toBe('retirement_unapproved')
    expect(refusal(preflight({ binding: null, admission: null, effects: null }))).toBe(
      'retirement_binding_mismatch',
    )
  })

  it('throws at install time on the same mismatch the preflight refuses', () => {
    expect(() => assertReplyLibraryRetirementBinding(APPROVED, APPROVED)).not.toThrow()
    expect(() =>
      assertReplyLibraryRetirementBinding(APPROVED, { ...APPROVED, trialRef: 'other' }),
    ).toThrow(/retirement_binding_mismatch/)
    expect(() => assertReplyLibraryRetirementBinding(null, APPROVED)).toThrow(
      /retirement_unapproved/,
    )
  })
})

describe('reply library retirement evidence subjects', () => {
  it('labels scheduled, isolated, manual and unadmitted runs apart from daily expiry', () => {
    const subjects = [
      replyLibraryRetirementSubject('scheduled'),
      replyLibraryRetirementSubject('restore'),
      replyLibraryRetirementSubject('operator'),
      replyLibraryRetirementSubject('unadmitted'),
    ]
    expect(subjects).toEqual([
      `${REPLY_LIBRARY_RETIREMENT_SUBJECT}:scheduled`,
      `${REPLY_LIBRARY_RETIREMENT_SUBJECT}:restore`,
      `${REPLY_LIBRARY_RETIREMENT_SUBJECT}:operator`,
      `${REPLY_LIBRARY_RETIREMENT_SUBJECT}:unadmitted`,
    ])
    expect(new Set(subjects).size).toBe(4)
    expect(subjects).not.toContain(REPLY_SELECTION_EXPIRED_SUBJECT)
    expect(subjects).not.toContain(REPLY_LIBRARY_RETIREMENT_SUBJECT)
  })
})
