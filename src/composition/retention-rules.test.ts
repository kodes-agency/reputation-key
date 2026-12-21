import { describe, expect, it, vi } from 'vitest'
import type { ReplyLibraryRetirementApproval } from '#/shared/db/retention/reply-library-retirement-approval'
import { replyLibraryRetirementEffects } from './reply-scope-effects'
import {
  installLibraryRetirement,
  installedLibraryRetirement,
  REPLY_LIBRARY_RETIREMENT_BINDING,
  REPLY_LIBRARY_RETIREMENT_RELEASE,
} from './retention-rules'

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

describe('legacy library retirement as shipped', () => {
  // Pinning either value takes the separate, owner-approved retirement
  // deployment whose references match the restricted release record.
  it('pins no release value and no binding', () => {
    expect(REPLY_LIBRARY_RETIREMENT_RELEASE).toBeNull()
    expect(REPLY_LIBRARY_RETIREMENT_BINDING).toBeNull()
  })

  it('installs nothing, for the worker and isolated restore alike', () => {
    expect(installedLibraryRetirement()).toBeNull()
  })
})

describe('installLibraryRetirement', () => {
  it('is inert only when neither value is pinned', () => {
    expect(installLibraryRetirement(null, null, writer)).toBeNull()
  })

  it('hands the release value, the binding and the narrow writer through unchanged', () => {
    const supplied = { ...APPROVAL }
    const installed = installLibraryRetirement(APPROVAL, supplied, writer)
    expect(installed).toEqual({ writer, fixed: APPROVAL, supplied })
    expect(installed?.writer).toBe(writer)
    expect(installed?.fixed).toBe(APPROVAL)
    expect(installed?.supplied).toBe(supplied)
    expect(Object.isFrozen(installed)).toBe(true)
  })

  it('keeps a half-pinned installation enabled so the sweep refuses and records it', () => {
    expect(installLibraryRetirement(APPROVAL, null, writer)).toEqual({
      writer,
      fixed: APPROVAL,
      supplied: null,
    })
    expect(installLibraryRetirement(null, APPROVAL, writer)).toEqual({
      writer,
      fixed: null,
      supplied: APPROVAL,
    })
  })

  it('binds the projected Reputation writer when installed from composition', () => {
    const installed = installLibraryRetirement(
      APPROVAL,
      APPROVAL,
      replyLibraryRetirementEffects,
    )
    expect(installed?.writer).toBe(replyLibraryRetirementEffects)
  })
})
