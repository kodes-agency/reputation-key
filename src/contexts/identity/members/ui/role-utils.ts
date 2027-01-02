import type { Role } from '#/shared/domain/roles'
import type { BetaInteractiveRole } from '#/shared/domain/beta-interactive-role'

/** Role display text for forms, selects and badges. */
export function roleLabel(role: Role): string {
  switch (role) {
    case 'AccountAdmin':
      return 'Account Admin'
    case 'PropertyManager':
      return 'Property Manager'
    case 'Member':
      return 'Member'
    default: {
      const _exhaustive: never = role
      return String(_exhaustive)
    }
  }
}

/** What a Property Manager cannot do, in the same words wherever the role is chosen. */
export const MANAGER_LIMIT =
  'Can’t add managers, connect Google or change organization settings'

/** One line on what a role can do, shown wherever a person picks or reviews a role. */
export function roleDescription(role: BetaInteractiveRole): string {
  switch (role) {
    case 'AccountAdmin':
      return 'Sees every property. Manages members, the Google connection, AI consent and organization settings.'
    case 'PropertyManager':
      return `Works on the properties you choose: inbox, replies, portals and goals. ${MANAGER_LIMIT}.`
    default: {
      const _exhaustive: never = role
      return String(_exhaustive)
    }
  }
}
