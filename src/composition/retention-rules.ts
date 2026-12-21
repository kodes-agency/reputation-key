import { getAuditEventRetentionRule } from '#/contexts/feed/public-api'
import { RETENTION_RULES as SHARED_RETENTION_RULES } from '#/shared/jobs/retention-sweep.job'
import type { RetentionRule } from '#/shared/db/retention/execute-retention-rule'
import type { ReplyLibraryRetirementApproval } from '#/shared/db/retention/reply-library-retirement-approval'
import type { ReplyLibraryRetirementEffects } from '#/shared/db/reply-scope-effects'
import type { ReplyLibraryRetirementInstallation } from '#/shared/jobs/reply-library-retirement-sweep'
import { replyLibraryRetirementEffects } from './reply-scope-effects'

export const RETENTION_RULES: ReadonlyArray<RetentionRule> = [
  getAuditEventRetentionRule(),
  ...SHARED_RETENTION_RULES,
]

/**
 * The owner-approved one-time retirement of legacy reply library links: the
 * non-sensitive references to the restricted release record, pinned as a fixed
 * value. Null: no retirement is approved. Setting it takes the separate
 * retirement deployment that follows the existing owner-approved release
 * pattern, with every reference compared against that record at deploy
 * preflight; queue payloads, operator enqueues and environment variables
 * cannot set it.
 */
export const REPLY_LIBRARY_RETIREMENT_RELEASE: ReplyLibraryRetirementApproval | null =
  null

/**
 * The retirement binding this image installs. It must equal the release value
 * field by field; a half-pinned or differing pair is refused and recorded.
 */
export const REPLY_LIBRARY_RETIREMENT_BINDING: ReplyLibraryRetirementApproval | null =
  null

/** Null only when neither value is pinned; otherwise an installation to check. */
export function installLibraryRetirement(
  fixed: ReplyLibraryRetirementApproval | null,
  supplied: ReplyLibraryRetirementApproval | null,
  writer: ReplyLibraryRetirementEffects,
): ReplyLibraryRetirementInstallation | null {
  if (fixed === null && supplied === null) return null
  return Object.freeze({ writer, fixed, supplied })
}

/**
 * The one retirement binding for the registered worker and isolated restore
 * alike, with the narrow Reputation writer. Null keeps the pass inert.
 */
export function installedLibraryRetirement(): ReplyLibraryRetirementInstallation | null {
  return installLibraryRetirement(
    REPLY_LIBRARY_RETIREMENT_RELEASE,
    REPLY_LIBRARY_RETIREMENT_BINDING,
    replyLibraryRetirementEffects,
  )
}
