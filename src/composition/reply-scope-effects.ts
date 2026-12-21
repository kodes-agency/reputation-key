import { replyScopeEffects } from '#/contexts/reputation/public-api'
import type {
  ReplyLibraryRetirementEffects,
  ReplyScopeEffects,
} from '#/shared/db/reply-scope-effects'

/**
 * Purge, restore fencing and the organization lifecycle end Replies through
 * the Reputation writer. Every entry point that can reach them is handed this
 * where it is built: the Application Container, the context builds, and the
 * deploy and operator scripts that run without a container.
 */
export const reputationReplyScopeEffects: ReplyScopeEffects = replyScopeEffects

/**
 * Just the legacy library retirement method, projected from the same writer.
 * Only the installed retention binding receives it (Property reply voice,
 * "Retire legacy library links").
 */
export const replyLibraryRetirementEffects: ReplyLibraryRetirementEffects = Object.freeze(
  { retireLegacyLibraryLinks: replyScopeEffects.retireLegacyLibraryLinks },
)
