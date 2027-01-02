import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { PortalGoalPanel } from './-portal-goal-panel'

// The table leaves out the goal that the card shows. A card that is not drawn,
// because its latest read failed over an earlier answer, must leave the row.

vi.mock('#/shared/hooks/usePermissions', () => ({
  usePermissions: () => ({ can: () => true }),
}))
vi.mock('./-portal-goal-queries', () => ({
  portalGoalCardQuery: () => ({ queryKey: ['card'], queryFn: async () => null }),
  portalGoalCommands: {},
  markPortalGoalReadsStale: async () => undefined,
}))
vi.mock(
  '../../../../../contexts/reporting/monthly-goals/ui/portal-goal-sheet-host',
  () => ({
    focusPortalGoalCardTitle: () => undefined,
    portalGoalDoorShown: () => false,
    usePortalGoalSheet: () => ({ open: () => undefined, sheet: null }),
  }),
)
vi.mock('#/contexts/reporting/monthly-goals/ui/portal-goal-section', () => ({
  PortalGoalSection: ({ extras }: { extras?: string }) => extras ?? null,
}))

function panel(failed: boolean): string {
  const client = new QueryClient()
  client.setQueryData(['card'], { state: 'goal', goal: { programId: 'program-1' } })
  if (failed)
    client
      .getQueryCache()
      .find({ queryKey: ['card'] })
      ?.setState({ status: 'error', error: new Error('offline') })
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(PortalGoalPanel, {
        propertyId: 'property-1',
        overview: { propertyName: 'Seaview Hotel', rating: null },
        extras: (monthlyGoalId) => `left out: ${monthlyGoalId ?? 'none'}`,
      }),
    ),
  )
}

describe('PortalGoalPanel', () => {
  it('leaves the drawn card’s goal out of the table', () => {
    expect(panel(false)).toBe('left out: program-1')
  })

  it('keeps the row when a later read fails over an earlier answer', () => {
    expect(panel(true)).toBe('left out: none')
  })
})
