import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { createRouteHarness } from '#/routes/route-harness'
import { AlertRecipients } from './-alert-recipients'
import { responsibleManagersQuery } from './properties/$propertyId/-settings-queries'
import { portalOverviewQuery } from './properties/$propertyId/portals/-portal-overview-data'

async function renderRecipients(feedbackOnly: boolean) {
  const { provide, queryClient } = await createRouteHarness({
    authz: {
      effectivePermissions: ['property.read', 'portal.read'],
      scopeByPermission: {},
    },
    capabilities: { allowed: ['portal.read'], refused: [] },
  })
  queryClient.setQueryData([...responsibleManagersQuery('a').queryKey], {
    assignments: [],
    eligibleManagers: [{ userId: 'user-1', role: 'AccountAdmin' }],
    revision: 1,
    responsibilityNeeded: true,
  })
  queryClient.setQueryData([...portalOverviewQuery('a').queryKey], {
    portals: [
      {
        portalId: 'desk',
        propertyId: 'a',
        name: 'Front desk',
        publicationState: 'published',
        responsibleManagerUserIds: ['user-1'],
      },
    ],
  })
  return renderToStaticMarkup(
    provide(createElement(AlertRecipients, { propertyId: 'a', feedbackOnly })),
  )
}

it('keeps the recipients of private feedback closed on Team', async () => {
  const team = await renderRecipients(true)
  expect(team).toContain('Private feedback by portal (1)')
  expect(team).not.toContain('Front desk')
})

it('opens a short list of them in the notification settings', async () => {
  const settings = await renderRecipients(false)
  expect(settings).toContain('Private feedback by portal (1)')
  expect(settings).toContain('Front desk')
})
