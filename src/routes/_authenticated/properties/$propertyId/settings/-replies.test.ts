import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { replyLibraryFixture } from '#/contexts/reputation/library/ui/reply-library.stories.fixtures'
import { scenarioLibrary } from '#/contexts/reputation/library/ui/reply-scenario-editor.stories.fixtures'
import { propertiesQuery, propertyQuery } from '#/routes/-queries/route-queries'
import { createRouteHarness } from '#/routes/route-harness'
import { propertyReplyLibraryQuery } from './-reply-library-query'
import { Route } from './replies'

afterEach(() => {
  vi.restoreAllMocks()
})

it.each([
  {
    page: 'with a situations editor',
    library: scenarioLibrary(),
    summary: 'Advanced: situations and templates',
    folded: ['Replies by situation', 'Templates'],
  },
  {
    page: 'without one',
    library: replyLibraryFixture({ reviewedReplies: undefined }),
    summary: 'Advanced: templates',
    folded: ['Templates'],
  },
])(
  'shows the language and the voice first and folds the rest ($page)',
  async ({ library, summary, folded }) => {
    const { provide, queryClient } = await createRouteHarness()
    const property = { id: 'a', name: 'Harbor Hotel', defaultReplyLanguage: 'en-Latn' }
    queryClient.setQueryData([...propertyQuery('a').queryKey], { property })
    queryClient.setQueryData([...propertiesQuery.queryKey], { properties: [property] })
    queryClient.setQueryData([...propertyReplyLibraryQuery('a').queryKey], library)
    vi.spyOn(Route, 'useParams').mockReturnValue({ propertyId: 'a' })
    const component = Route.options.component
    if (!component) throw new Error('Missing Replies page')

    const page = renderToStaticMarkup(provide(createElement(component)))

    const headings = (html: string) =>
      [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/gu)].map(([, text]) => text)
    const [shown = '', rest = ''] = page.split(/(?=<details)/u)
    expect(headings(shown)).toEqual(['Reply language', 'Reply voice'])
    expect(rest).toMatch(/^<details(?![^>]*\sopen)[^>]*>/u)
    expect(/<summary[^>]*>([^<]+)/u.exec(rest)?.[1]).toBe(summary)
    // Closed, they stay mounted, so an unsaved situation edit is still there on reopening.
    expect(headings(rest)).toEqual(folded)
  },
)
