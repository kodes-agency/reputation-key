// The temporary history panel is drawn only when the page is handed the probe.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./google-performance-section', () => ({
  GooglePerformanceSection: () => null,
}))
vi.mock('./google-history-probe-panel', () => ({
  GoogleHistoryProbePanel: () => createElement('div', null, 'history-probe-panel'),
}))
vi.mock('#/components/layout/page-shell', () => ({
  PageShell: (p: { children: unknown }) =>
    createElement('div', null, p.children as never),
}))
vi.mock('#/components/layout/page-header', () => ({ PageHeader: () => null }))
vi.mock('#/components/features/dashboard/dashboard-range-control', () => ({
  DashboardRangeControl: () => null,
  RangeLimitNote: () => null,
}))

import { PropertyGooglePage } from './property-google-page'

const render = (historyProbe?: unknown) =>
  renderToStaticMarkup(
    createElement(PropertyGooglePage, {
      property: { id: 'p-1', name: 'The Harbour' },
      propertyId: 'p-1',
      range: '30d',
      onRangeChange: () => undefined,
      performanceFns: {} as never,
      ...(historyProbe === undefined ? {} : { historyProbe: historyProbe as never }),
    }),
  )

describe('PropertyGooglePage history panel', () => {
  it('draws the panel when it is handed the probe', () => {
    expect(render(() => undefined)).toContain('history-probe-panel')
  })
  it('leaves it out when there is no probe', () => {
    expect(render()).not.toContain('history-probe-panel')
    expect(render(null)).not.toContain('history-probe-panel')
  })
})
