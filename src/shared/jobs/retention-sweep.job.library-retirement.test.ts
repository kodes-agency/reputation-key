// The one-time legacy library link retirement in the registered worker's sweep:
// inert without an installation, scheduled only on a scheduler firing, refused
// and recorded on anything else, and never at the cost of ordinary expiry.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '#/shared/db'
import type { RetentionRule } from '#/shared/db/retention/execute-retention-rule'
import type { ReplyLibraryRetirementApproval } from '#/shared/db/retention/reply-library-retirement-approval'

const mockLogger = vi.hoisted(() => ({
  warn: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}))
const selection = vi.hoisted(() =>
  Object.freeze({
    subject: 'reply_selection.expired' as const,
    expire: vi.fn(async () => ({ batches: 0, deleted: 0, held: 0, capped: false })),
    countResidual: vi.fn(async () => ({ unheld: 0, held: 0 })),
  }),
)
const inspection = vi.hoisted(() => ({
  list: vi.fn(),
  inspect: vi.fn(),
}))

vi.mock('#/shared/db/retention/reply-local-selection-retention', () => ({
  REPLY_SELECTION_EXPIRED_SUBJECT: 'reply_selection.expired',
  REPLY_SELECTION_RETENTION: selection,
}))
vi.mock('#/shared/db/retention/execute-retention-rule', () => ({
  executeRetentionRule: vi.fn(async () => ({
    batches: 1,
    rowsDeleted: 3,
    rowsRedacted: 0,
    capped: false,
  })),
}))
vi.mock('#/shared/db/retention/evidence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/shared/db/retention/evidence')>()),
  openRetentionRun: vi.fn(async (_db, subject: string) => `run-${subject}`),
  closeRetentionRun: vi.fn(async () => {}),
}))
vi.mock('#/shared/db/retention/reply-library-retirement-inspection', () => ({
  listReplyLibraryRetirementCandidates: inspection.list,
  inspectReplyLibraryRetirement: inspection.inspect,
}))
vi.mock('#/shared/db/migration-journal-order', () => ({
  readMigrationJournal: () => [{ idx: 0, tag: '0174_retire_links', when: 1 }],
  collectMigrationJournalFaults: vi.fn(() => []),
}))
vi.mock('#/shared/observability/logger', () => ({
  getLogger: vi.fn(() => mockLogger),
  sanitizeTelemetryValue: vi.fn((value) => value),
}))

import { executeRetentionRule } from '#/shared/db/retention/execute-retention-rule'
import { closeRetentionRun, openRetentionRun } from '#/shared/db/retention/evidence'
import { REPLY_SELECTION_RETENTION } from '#/shared/db/retention/reply-local-selection-retention'
import {
  createRetentionSweepHandler,
  createScheduledRetentionSweepHandler,
} from './retention-sweep.job'
import type { ReplyLibraryRetirementInstallation } from './reply-library-retirement-sweep'

const NOW = new Date('2027-01-05T03:00:00Z')
const RULE: RetentionRule = {
  subject: 'a.old',
  table: 'a_table',
  keyColumns: ['id'],
  tsColumn: 'created_at',
  olderThanMs: 1,
}
const FIRING = { repeatJobKey: 'retention-sweep::daily', data: {} } as never
const ENQUEUED = { data: { trigger: 'scheduled' } } as never
const SCHEDULED = 'reply_library.legacy_links_retired:scheduled'
const OPERATOR = 'reply_library.legacy_links_retired:operator'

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
const SCOPE = Object.freeze({
  organizationId: 'org-1',
  propertyId: 'prop-1',
  reviewId: 'rev-1',
  replyId: 'reply-1',
  stateRevision: 3,
  publicationCycle: 1,
})
const CLEAN = Object.freeze({ remaining: 0, malformed: 0, held: 0, orphaned: 0 })

const retire = vi.fn()
const writer = Object.freeze({ retireLegacyLibraryLinks: retire })
const tx = {
  execute: vi.fn(async () => ({
    rows: [{ hash: 'h0', created_at: '1', primary_db: true }],
  })),
}
const db = {
  transaction: vi.fn(async (work: (t: unknown) => unknown) => work(tx)),
} as unknown as Database

function installation(
  overrides: Partial<ReplyLibraryRetirementInstallation> = {},
): ReplyLibraryRetirementInstallation {
  return { writer, fixed: APPROVAL, supplied: { ...APPROVAL }, ...overrides }
}

function handlerWith(replyLibraryRetirement: unknown, environment = 'closed-beta-v2') {
  return createScheduledRetentionSweepHandler({
    db,
    clock: () => NOW,
    rules: [RULE],
    replySelectionRetention: REPLY_SELECTION_RETENTION,
    replyLibraryRetirement: replyLibraryRetirement as ReplyLibraryRetirementInstallation,
    retirementEnvironment: () => environment,
  })
}

const openedSubjects = () => vi.mocked(openRetentionRun).mock.calls.map((c) => c[1])
const closeOf = (subject: string) =>
  vi.mocked(closeRetentionRun).mock.calls.find((c) => c[1] === `run-${subject}`)?.[2]

function expectOrdinaryExpiryRan() {
  expect(selection.expire).toHaveBeenCalledTimes(1)
  expect(executeRetentionRule).toHaveBeenCalledTimes(1)
  expect(closeOf('a.old')).toMatchObject({ outcome: 'completed' })
}

describe('legacy library link retirement in the registered worker', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    retire.mockResolvedValue('changed')
    inspection.list.mockResolvedValueOnce([SCOPE]).mockResolvedValue([])
    inspection.inspect.mockResolvedValue(CLEAN)
  })

  it('stays inert with no installation: no run, no writer, ordinary expiry unchanged', async () => {
    await expect(handlerWith(null)(FIRING)).resolves.toBeUndefined()
    expect(openedSubjects()).not.toContain(SCHEDULED)
    expect(openedSubjects().some((s) => s.startsWith('reply_library'))).toBe(false)
    expect(retire).not.toHaveBeenCalled()
    expect(db.transaction).not.toHaveBeenCalled()
    expectOrdinaryExpiryRan()
  })

  it('runs the approved pass on a scheduler firing after ordinary expiry and certifies it', async () => {
    await expect(handlerWith(installation())(FIRING)).resolves.toBeUndefined()
    expect(retire).toHaveBeenCalledTimes(1)
    expect(retire).toHaveBeenCalledWith(tx, SCOPE)
    expect(closeOf(SCHEDULED)).toMatchObject({
      outcome: 'completed',
      rowsRedacted: 1,
      rowsDeleted: 0,
    })
    const order = openedSubjects()
    expect(order.indexOf(SCHEDULED)).toBeGreaterThan(order.indexOf('a.old'))
    expectOrdinaryExpiryRan()
  })

  it('refuses and records an operator enqueue, even one claiming to be scheduled', async () => {
    await expect(handlerWith(installation())(ENQUEUED)).rejects.toThrow(OPERATOR)
    expect(openedSubjects()).toContain(OPERATOR)
    expect(openedSubjects()).not.toContain(SCHEDULED)
    expect(closeOf(OPERATOR)).toMatchObject({
      outcome: 'failed',
      errorCode: 'retirement_unadmitted',
    })
    expect(retire).not.toHaveBeenCalled()
    expect(db.transaction).not.toHaveBeenCalled()
    expectOrdinaryExpiryRan()
  })

  it.each([
    ['no release value', { fixed: null }, 'retirement_unapproved'],
    ['no supplied binding', { supplied: null }, 'retirement_binding_mismatch'],
    [
      'a substituted backup reference',
      { supplied: { ...APPROVAL, backupVerificationRef: 'backup-2' } },
      'retirement_binding_mismatch',
    ],
    [
      'a substituted decision reference',
      { supplied: { ...APPROVAL, decisionRef: 'decision-2' } },
      'retirement_binding_mismatch',
    ],
    ['no writer method', { writer: {} as never }, 'retirement_unwired'],
  ] as const)(
    'refuses an installation with %s before any row write and keeps ordinary expiry',
    async (_label, overrides, code) => {
      const handler = handlerWith(installation(overrides))
      expect(mockLogger.error).toHaveBeenCalledWith(
        { code },
        'Reply library retirement installation refused',
      )
      await expect(handler(FIRING)).rejects.toThrow(SCHEDULED)
      expect(closeOf(SCHEDULED)).toMatchObject({ outcome: 'failed', errorCode: code })
      expect(retire).not.toHaveBeenCalled()
      expect(db.transaction).not.toHaveBeenCalled()
      expectOrdinaryExpiryRan()
    },
  )

  it('fails closed when the installation key is missing altogether', async () => {
    await expect(handlerWith(undefined)(FIRING)).rejects.toThrow(SCHEDULED)
    expect(closeOf(SCHEDULED)).toMatchObject({
      outcome: 'failed',
      errorCode: 'retirement_unapproved',
    })
    expect(retire).not.toHaveBeenCalled()
    expectOrdinaryExpiryRan()
  })

  it('refuses a firing in another environment', async () => {
    await expect(handlerWith(installation(), 'cell-us')(FIRING)).rejects.toThrow(
      SCHEDULED,
    )
    expect(closeOf(SCHEDULED)).toMatchObject({
      outcome: 'failed',
      errorCode: 'retirement_target_mismatch',
    })
    expect(retire).not.toHaveBeenCalled()
  })

  it('fails the run on a writer error and still completes ordinary expiry', async () => {
    retire.mockRejectedValue(new Error('writer down'))
    await expect(handlerWith(installation())(FIRING)).rejects.toThrow(SCHEDULED)
    expect(closeOf(SCHEDULED)).toMatchObject({
      outcome: 'failed',
      errorCode: 'retirement_writer_error',
      rowsRedacted: 0,
    })
    expectOrdinaryExpiryRan()
  })

  it('records a failed run when the candidate read throws, and keeps ordinary expiry', async () => {
    inspection.list.mockReset().mockRejectedValue(new Error('read failed'))
    await expect(handlerWith(installation())(FIRING)).rejects.toThrow(SCHEDULED)
    expect(closeOf(SCHEDULED)).toMatchObject({
      outcome: 'failed',
      errorCode: 'retirement_failed',
    })
    expectOrdinaryExpiryRan()
  })

  it('never certifies while the independent count finds a remaining tuple', async () => {
    inspection.inspect.mockResolvedValue({ ...CLEAN, remaining: 1, malformed: 1 })
    await expect(handlerWith(installation())(FIRING)).rejects.toThrow(SCHEDULED)
    expect(closeOf(SCHEDULED)).toMatchObject({
      outcome: 'failed',
      errorCode: 'retirement_residual',
    })
  })

  it('never runs from the explicit apply path, whatever it is handed', async () => {
    const handler = createRetentionSweepHandler({
      db,
      clock: () => NOW,
      rules: [RULE],
      replyLibraryRetirement: installation(),
    } as never)
    await handler(FIRING)
    expect(openedSubjects().some((s) => s.startsWith('reply_library'))).toBe(false)
    expect(retire).not.toHaveBeenCalled()
  })
})
