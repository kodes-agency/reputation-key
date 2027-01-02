import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { selectValues } from '#/shared/testing/select-values'
import { STAFF_HOME_FIXTURE, STAFF_HOME_FNS } from './staff-home-fixtures'
import { StaffHomeView } from './staff-home-view'

// The account menu navigates, and this markup has no router.
vi.mock('./staff-account-menu', () => ({ StaffAccountMenu: () => null }))

it('names the property in view before the list of properties has mounted', () => {
  const [harbor] = STAFF_HOME_FIXTURE.participations
  const spa = { ...harbor!, participationId: 'spa', propertyName: 'Harbor Spa' }
  const html = renderToStaticMarkup(
    createElement(StaffHomeView, {
      home: { ...STAFF_HOME_FIXTURE, participations: [harbor!, spa] },
      participation: spa,
      search: { tab: 'code', p: 'spa', period: 'month', compare: false },
      onSearch: vi.fn(),
      fns: STAFF_HOME_FNS,
      embedded: true,
      // The code itself waits while the property changes; its name does not.
      switching: true,
    }),
  )
  expect(selectValues(html)).toEqual(['Harbor Spa'])
})
