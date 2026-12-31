import {
  createRootRouteWithContext,
  HeadContent,
  Scripts,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import type { QueryClient } from '@tanstack/react-query'

import {
  ServedClockContext,
  servedAtProps,
  useServedAt,
} from '#/components/hooks/served-clock'
import { Footer } from '#/components/layout/footer'
import { Header } from '#/components/layout/header'
import { useSignOut } from '#/components/hooks/use-sign-out'
import { showsPublicChrome } from '#/shared/routing/public-chrome'
import { documentLanguageOfMatches } from '#/shared/routing/document-language'
import { FontSetLinks } from '#/components/layout/font-set-links'
import { fontSetOfMatches } from '#/shared/fonts/font-sets'
import { Toaster } from '#/components/ui/sonner'
import appCss from '#/styles.css?url'
import { notificationFns } from '#/routes/-notification-fns'
import { getBrowserObservabilityConfigFn } from '#/shared/observability/browser-observability.server'

const THEME_INIT_SCRIPT = `(function(){try{var stored=window.localStorage.getItem('theme');var mode=(stored==='light'||stored==='dark'||stored==='auto')?stored:'light';var prefersDark=window.matchMedia('(prefers-color-scheme: dark)').matches;var resolved=mode==='auto'?(prefersDark?'dark':'light'):mode;var root=document.documentElement;root.classList.remove('light','dark');root.classList.add(resolved);root.style.colorScheme=resolved;}catch(e){}})();`

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient
  /** Reports an unexpected failure to monitoring; an expected refusal is not one. */
  reportUnexpectedFailure: (error: unknown) => void
}>()({
  loader: () => getBrowserObservabilityConfigFn(),
  head: ({ loaderData }) => ({
    meta: [
      { charSet: 'utf-8' },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      { title: 'Reputation Key' },
      ...(loaderData ? [{ name: 'repkey-release', content: loaderData.release }] : []),
      ...(loaderData?.observability
        ? [
            { name: 'repkey-sentry-dsn', content: loaderData.observability.dsn },
            { name: 'repkey-sentry-release', content: loaderData.observability.release },
            {
              name: 'repkey-sentry-environment',
              content: loaderData.observability.environment,
            },
          ]
        : []),
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.svg' },
    ],
  }),
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const signOut = useSignOut()
  const cspNonce = router.options.ssr?.nonce
  // One reading for the request: the server prints text from it and the browser
  // hydrates from the same one (`useServedNow`).
  const servedAt = useServedAt()

  const showChrome = useRouterState({
    select: (s) => {
      const ids = s.matches.map((m) => m.routeId)
      return showsPublicChrome(ids)
    },
  })

  // The guest portal is rendered entirely in the guest's locale, any of the
  // six: see `documentLanguageOfMatches` for why `lang` must follow it.
  const documentLanguage = useRouterState({
    select: (s) => documentLanguageOfMatches(s.matches),
  })

  // Which web fonts this page loads. `styles.css` imports no fonts: the root
  // links exactly one set, chosen from the route
  // loaders (`/p/$token` declares 'guest' for the Immersive Hub). Read from the
  // router state rather than this route's `head`, so a client-side navigation
  // between an app page and a guest page swaps the set even though the root
  // match itself is kept.
  const fontSet = useRouterState({
    select: (s) => fontSetOfMatches(s.matches),
  })

  return (
    <html lang={documentLanguage} {...servedAtProps(servedAt)} suppressHydrationWarning>
      <head>
        {/* The CSP nonce only exists on the server, and browsers scrub the `nonce`
            content attribute from the DOM once the document is parsed (HTML spec
            nonce-hiding), so the client always reads it back as "". Hydration can
            therefore never match here — suppress it on this one element rather than
            let every page log "A tree hydrated but some attributes … didn't match".
            `suppressHydrationWarning` on <html> does not cover descendants. */}
        <script
          nonce={cspNonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
        <FontSetLinks fontSet={fontSet} locale={documentLanguage} />
        <HeadContent />
      </head>
      <body className="font-sans antialiased [overflow-wrap:anywhere] selection:bg-primary/25">
        <ServedClockContext.Provider value={servedAt}>
          {showChrome ? (
            <>
              <Header
                onSignOut={() => {
                  void signOut().catch(() => undefined)
                }}
                notificationFns={notificationFns}
              />
              <main>{children}</main>
              <Footer />
            </>
          ) : (
            children
          )}
        </ServedClockContext.Provider>
        <Toaster position="top-right" closeButton />
        <Scripts />
      </body>
    </html>
  )
}
