// /settings is the list of settings pages for a manager; other roles have their
// own sidebar and go to Profile.
import { describe, expect, it } from 'vitest'
import { runRouteHook } from '#/routes/route-harness'
import type { Role } from '#/shared/domain/roles'
import { Route } from './index'

const open = (role: Role) => runRouteHook(Route.options.beforeLoad, { context: { role } })

describe('the /settings page', () => {
  it.each(['PropertyManager', 'AccountAdmin'] as const)('opens for %s', (role) => {
    expect(() => open(role)).not.toThrow()
  })

  it('sends a Member to Profile', () => {
    expect(() => open('Member')).toThrow(
      expect.objectContaining({
        options: expect.objectContaining({ to: '/settings/profile' }),
      }),
    )
  })
})
