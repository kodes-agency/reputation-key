// The worker's binding of the one-time legacy library link retirement: the
// install check, the admission a job earns and the guard each transaction
// re-checks.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Tx } from '#/shared/outbox/commit'
import type { ReplyLibraryRetirementApproval } from '#/shared/db/retention/reply-library-retirement-approval'

const journal = vi.hoisted(() => ({
  entries: [
    { idx: 0, tag: '0000_first', when: 1 },
    { idx: 1, tag: '0174_retire_links', when: 2 },
  ] as ReadonlyArray<{ idx: number; tag: string; when: number }>,
  faults: vi.fn((): ReadonlyArray<{ object: string; detail: string }> => []),
}))
vi.mock('#/shared/db/migration-journal-order', () => ({
  readMigrationJournal: () => journal.entries,
  collectMigrationJournalFaults: journal.faults,
}))

import {
  checkReplyLibraryRetirementInstallation,
  replyLibraryRetirementAdmission,
} from './reply-library-retirement-sweep'

const APPROVAL: ReplyLibraryRetirementApproval = Object.freeze({
  operation: 'reply_library.retire_legacy_links',
  version: 1,
  targetEnvironment: 'closed-beta-v2',
  journalHead: '0174_retire_links',
  releaseRef: 'release-2027-01',
  decisionRef: 'decision-1',
  trialRef: 'trial-1',
  backupVerificationRef: 'backup-1',
  isolatedRestoreRef: 'restore-1',
  replayCheckRef: 'replay-1',
  writerDrainRef: 'drain-1',
  scope: Object.freeze({ kind: 'all' as const }),
  limits: Object.freeze({ pageSize: 100, maxPages: 100 }),
})
const writer = Object.freeze({ retireLegacyLibraryLinks: vi.fn() })
const FIRING = { repeatJobKey: 'retention-sweep::daily' }
const ENQUEUED = {}

function migrationRows(count: number, primary = true) {
  return Array.from({ length: count }, (_, i) => ({
    hash: `h${i}`,
    created_at: String(i + 1),
    primary_db: primary,
  }))
}

function fakeTx(rows: () => unknown[]) {
  const execute = vi.fn(async () => ({ rows: rows() }))
  return { tx: { execute } as unknown as Tx, execute }
}

describe('checkReplyLibraryRetirementInstallation', () => {
  it('admits a complete installation whose binding equals the release value', () => {
    expect(
      checkReplyLibraryRetirementInstallation({
        writer,
        fixed: APPROVAL,
        supplied: { ...APPROVAL },
      }),
    ).toBeNull()
  })

  it('refuses an installation with no release value', () => {
    expect(
      checkReplyLibraryRetirementInstallation({
        writer,
        fixed: null,
        supplied: APPROVAL,
      }),
    ).toBe('retirement_unapproved')
  })

  it('refuses an installation with no supplied binding', () => {
    expect(
      checkReplyLibraryRetirementInstallation({
        writer,
        fixed: APPROVAL,
        supplied: null,
      }),
    ).toBe('retirement_binding_mismatch')
  })

  it.each([
    'releaseRef',
    'decisionRef',
    'trialRef',
    'backupVerificationRef',
    'isolatedRestoreRef',
    'replayCheckRef',
    'writerDrainRef',
    'targetEnvironment',
  ] as const)('refuses a binding whose %s differs from the release value', (key) => {
    const supplied = { ...APPROVAL, [key]: `${APPROVAL[key]}-other` }
    expect(
      checkReplyLibraryRetirementInstallation({ writer, fixed: APPROVAL, supplied }),
    ).toBe('retirement_binding_mismatch')
  })

  it('refuses a binding with another scope or other limits', () => {
    const scoped = {
      ...APPROVAL,
      scope: { kind: 'organizations', organizationIds: ['org-1'] },
    }
    const wider = { ...APPROVAL, limits: { pageSize: 100, maxPages: 99 } }
    expect(
      checkReplyLibraryRetirementInstallation({
        writer,
        fixed: APPROVAL,
        supplied: scoped,
      }),
    ).toBe('retirement_binding_mismatch')
    expect(
      checkReplyLibraryRetirementInstallation({
        writer,
        fixed: APPROVAL,
        supplied: wider,
      }),
    ).toBe('retirement_binding_mismatch')
  })

  it('refuses a missing or invalid writer method', () => {
    expect(
      checkReplyLibraryRetirementInstallation({
        writer: {},
        fixed: APPROVAL,
        supplied: APPROVAL,
      }),
    ).toBe('retirement_unwired')
    expect(
      checkReplyLibraryRetirementInstallation({
        writer: { retireLegacyLibraryLinks: 'yes' },
        fixed: APPROVAL,
        supplied: APPROVAL,
      }),
    ).toBe('retirement_unwired')
  })

  it('refuses a missing installation as unapproved without calling the writer', () => {
    expect(checkReplyLibraryRetirementInstallation(undefined)).toBe(
      'retirement_unapproved',
    )
    expect(writer.retireLegacyLibraryLinks).not.toHaveBeenCalled()
  })
})

describe('replyLibraryRetirementAdmission', () => {
  beforeEach(() => {
    journal.faults.mockReset()
    journal.faults.mockReturnValue([])
  })

  it('admits only a scheduler firing as scheduled, at the image journal head', () => {
    const admission = replyLibraryRetirementAdmission(FIRING, 'closed-beta-v2')
    expect(admission).toMatchObject({
      trigger: 'scheduled',
      environment: 'closed-beta-v2',
      journalHead: '0174_retire_links',
    })
  })

  it('labels an operator enqueue as operator, whatever its payload claims', () => {
    const job = { data: { trigger: 'scheduled', repeatJobKey: 'forged' } } as never
    expect(replyLibraryRetirementAdmission(job, 'closed-beta-v2')).toEqual({
      trigger: 'operator',
    })
    expect(replyLibraryRetirementAdmission(ENQUEUED, 'closed-beta-v2')).toEqual({
      trigger: 'operator',
    })
  })

  it('carries an empty environment when the runtime names none', () => {
    expect(replyLibraryRetirementAdmission(FIRING, null)).toMatchObject({
      trigger: 'scheduled',
      environment: '',
    })
  })

  async function guardOf(rows: () => unknown[]) {
    const admission = replyLibraryRetirementAdmission(FIRING, 'closed-beta-v2')
    if (admission.trigger !== 'scheduled') throw new Error('expected scheduled')
    const { tx, execute } = fakeTx(rows)
    return { revalidate: admission.revalidate, tx, execute }
  }

  it('holds on the primary at the image head and checks the full journal once', async () => {
    const { revalidate, tx } = await guardOf(() => migrationRows(2))
    await expect(revalidate(tx)).resolves.toBe(true)
    await expect(revalidate(tx)).resolves.toBe(true)
    expect(journal.faults).toHaveBeenCalledTimes(1)
    expect(journal.faults).toHaveBeenCalledWith([
      { hash: 'h0', createdAt: 1 },
      { hash: 'h1', createdAt: 2 },
    ])
  })

  it('fails on a replica', async () => {
    const { revalidate, tx } = await guardOf(() => migrationRows(2, false))
    await expect(revalidate(tx)).resolves.toBe(false)
  })

  it('fails when the database is not at the image journal', async () => {
    journal.faults.mockReturnValue([{ object: 'x', detail: 'row count' }])
    const { revalidate, tx } = await guardOf(() => migrationRows(1))
    await expect(revalidate(tx)).resolves.toBe(false)
  })

  it('fails on an empty migration table', async () => {
    const { revalidate, tx } = await guardOf(() => [])
    await expect(revalidate(tx)).resolves.toBe(false)
  })

  it('re-checks the full journal when the applied rows move during the run', async () => {
    let rows = migrationRows(2)
    const { revalidate, tx } = await guardOf(() => rows)
    await expect(revalidate(tx)).resolves.toBe(true)
    rows = migrationRows(3)
    journal.faults.mockReturnValue([{ object: 'x', detail: 'row count' }])
    await expect(revalidate(tx)).resolves.toBe(false)
    expect(journal.faults).toHaveBeenCalledTimes(2)
  })
})
