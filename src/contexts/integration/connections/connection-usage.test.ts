import { it, expect } from 'vitest'
import { connectionUsage } from './connection-usage.server'

it('reports the property binding independently of the account and hides unscoped properties and provider identifiers', () => {
  const connected = { id: 'a', organizationId: 'org' }
  const location = {
    organizationId: 'org',
    id: 'p',
    name: 'Bay',
    gbpAccountId: 'secret',
    gbpLocationId: 'secret',
    googlePrimaryCategory: 'secret',
    googleConnectionId: 'a',
    googleBindingState: 'account_confirmation_required' as const,
    lifecycleState: 'active' as const,
  }
  const result = connectionUsage(
    'org',
    [connected, { id: 'b', organizationId: 'other' }],
    [
      location,
      { ...location, id: 'other', organizationId: 'other' },
      { ...location, id: 'absent', googleConnectionId: 'b' },
      { ...location, id: 'unbound', googleConnectionId: null },
      { ...location, id: 'second', googleBindingState: 'active' },
    ],
  )
  expect(result).toEqual([
    {
      account: 'a',
      propertyId: 'p',
      name: 'Bay',
      state: 'account_confirmation_required',
    },
    { account: 'a', propertyId: 'second', name: 'Bay', state: 'active' },
  ])
})

it('drops a removed property once its Google link is cut, and keeps one that can still sync', () => {
  // Disconnecting keeps the account id on the property, for a later reconnect.
  const property = {
    organizationId: 'org',
    name: 'Bay',
    googleConnectionId: 'a',
    googleBindingState: 'disconnected' as const,
  }
  const result = connectionUsage(
    'org',
    [{ id: 'a', organizationId: 'org' }],
    [
      { ...property, id: 'removed', lifecycleState: 'archived' },
      { ...property, id: 'restored', lifecycleState: 'active' },
      {
        ...property,
        id: 'archived-only',
        lifecycleState: 'archived',
        googleBindingState: 'active',
      },
    ],
  )
  // The restored property needs reconnecting; the archived one still uses the account.
  expect(result.map((row) => [row.propertyId, row.state])).toEqual([
    ['restored', 'disconnected'],
    ['archived-only', 'active'],
  ])
})
