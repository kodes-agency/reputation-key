import type {
  GoogleBindingState,
  PropertyLifecycleState,
} from '#/contexts/property/public-api'

type Connection = Readonly<{ id: string; organizationId: string }>
type Property = Readonly<{
  id: string
  organizationId: string
  name: string
  googleConnectionId: string | null
  googleBindingState: GoogleBindingState
  lifecycleState: PropertyLifecycleState
}>

/**
 * A disconnect keeps the account id, so a restored property can be reconnected. Until
 * then a removed property no longer uses the account, and there is nothing to check.
 */
const leftTheAccount = (property: Property): boolean =>
  property.googleBindingState === 'disconnected' &&
  property.lifecycleState !== 'active' &&
  property.lifecycleState !== 'suspended'

// Join only authorized rows. Return local identifiers and display state,
// never provider keys, review URLs, category hints or the property record.
export function connectionUsage(
  organizationId: string,
  connections: readonly Connection[],
  properties: readonly Property[],
) {
  const visible = new Set(
    connections
      .filter((c) => c.organizationId === organizationId)
      .map((c) => String(c.id)),
  )
  return properties.flatMap((p) =>
    p.organizationId === organizationId &&
    p.googleConnectionId &&
    visible.has(p.googleConnectionId) &&
    !leftTheAccount(p)
      ? [
          {
            account: p.googleConnectionId,
            propertyId: String(p.id),
            name: p.name,
            state: p.googleBindingState,
          },
        ]
      : [],
  )
}
