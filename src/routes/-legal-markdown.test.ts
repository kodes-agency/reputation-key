import { describe, expect, it } from 'vitest'
import { Route as privacy } from './privacy'
import { Route as agreement } from './privacy_.beta-agreement'
import { Route as disclosure } from './privacy_.google-access-disclosure'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  RouterContextProvider,
} from '@tanstack/react-router'
import { renderLegalMarkdown } from './-legal-markdown'

describe('public documents', () => {
  it.each([
    ['/privacy', privacy],
    ['/privacy/beta-agreement', agreement],
    ['/privacy/google-access-disclosure', disclosure],
  ] as const)(
    'serves the published headings, linked sections and metadata on %s before hydration',
    async (path, route) => {
      const root = createRootRoute()
      const document = createRoute({ path, getParentRoute: () => root })
      const router = createRouter({
        routeTree: root.addChildren([document]),
        history: createMemoryHistory({ initialEntries: [path] }),
        isServer: true,
      })
      await router.load()
      const Component = route.options.component
      if (!Component) throw new Error('Public document route has no component')
      const page = renderToStaticMarkup(
        createElement(RouterContextProvider, {
          router,
          children: createElement(Component),
        }),
      )
      expect(page).not.toContain('accepted_by:')
      expect(page).toContain('<strong>Accountable owner:</strong>')
      expect(page).toContain('<strong>Effective date:</strong>')
      expect(page).toContain('<strong>Version:</strong>')
      const headings = [...page.matchAll(/<h2 id="([^"]+)">/gu)].map((match) => match[1])
      expect(headings.length).toBeGreaterThan(0)
      expect(new Set(headings).size).toBe(headings.length)
      for (const id of headings) expect(page).toContain(`href="#${id}"`)
      expect(page).toContain('href="#document-top"')
      if (path === '/privacy') {
        expect(page).toContain('href="/privacy/google-access-disclosure"')
        expect(page).toContain('href="/privacy/beta-agreement"')
        expect(page).toContain('<h2 id="contact">9. Changes and contact</h2>')
      }
    },
  )

  it('preserves links and handles repeated heading names', () => {
    const { html, sections } = renderLegalMarkdown(
      '# Terms\n\n## Details\n\n### Details\n\n## Details\n\n[Contact](/privacy#contact)',
    )
    expect(sections.map((section) => section.id)).toEqual(['details', 'details-3'])
    expect(html).toContain('<a href="/privacy#contact">Contact</a>')
  })
})
