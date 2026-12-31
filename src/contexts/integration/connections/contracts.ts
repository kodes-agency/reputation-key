import type { GoogleBindingState } from '#/contexts/property/public-api'
export type ConnectionUsage = Readonly<{
  account: string
  propertyId: string
  name: string
  state: GoogleBindingState
}>
// Integration context — GoogleConnection DTO
// Strips sensitive token fields before returning to API consumers.
// Per architecture: server functions map domain → DTO at the boundary.

import type { GoogleConnection, GoogleConnectionStatus } from '../domain/types'

export type GoogleConnectionDto = Readonly<{
  id: string
  organizationId: string
  /** The connected Google account's verified address; null until it re-consents. */
  accountEmail: string | null
  scopes: ReadonlyArray<string>
  connectedBy: string
  status: GoogleConnectionStatus
  createdAt: Date
  updatedAt: Date
}>

/** Map domain GoogleConnection → safe DTO (no encryptedAccessToken, encryptedRefreshToken, tokenExpiresAt). */
export function toGoogleConnectionDto(conn: GoogleConnection): GoogleConnectionDto {
  return {
    id: conn.id,
    organizationId: conn.organizationId,
    accountEmail: conn.googleAccountEmail,
    scopes: conn.scopes,
    connectedBy: conn.connectedBy,
    status: conn.status,
    createdAt: conn.createdAt,
    updatedAt: conn.updatedAt,
  }
}
