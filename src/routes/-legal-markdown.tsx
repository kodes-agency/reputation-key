import { ArrowUp, ChevronDown } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { InlineLink, inlineLinkClass } from '#/components/ui/inline-link'
import { LinkTab, LinkTabs } from '#/components/ui/link-tabs'
import { NavLink } from '#/components/ui/nav-link'
import { Marked } from 'marked'

const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n/

function headingSlug(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

  return slug || 'section'
}

type Section = Readonly<{ id: string; title: string }>

export function renderLegalMarkdown(source: string) {
  const sections: Section[] = []
  const headingCounts = new Map<string, number>()
  const parser = new Marked({
    async: false,
    gfm: true,
    renderer: {
      heading({ depth, text, tokens }) {
        const base = text === '9. Changes and contact' ? 'contact' : headingSlug(text)
        const count = headingCounts.get(base) ?? 0
        headingCounts.set(base, count + 1)
        const id = count === 0 ? base : `${base}-${count + 1}`

        if (depth === 2) sections.push({ id, title: text })
        return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`
      },
    },
  })

  const html = parser.parse(source.replace(FRONT_MATTER, ''), { async: false })
  return { html, sections }
}

const DOCUMENTS = [
  { to: '/privacy', label: 'Privacy notice' },
  { to: '/privacy/beta-agreement', label: 'Beta agreement' },
  { to: '/privacy/google-access-disclosure', label: 'Google access' },
] as const
type DocumentPath = (typeof DOCUMENTS)[number]['to']

function DocumentLinks({ current }: Readonly<{ current: DocumentPath }>) {
  return (
    <>
      <div className="hidden sm:block">
        <LinkTabs aria-label="Public documents">
          {DOCUMENTS.map(({ to, label }) => (
            <LinkTab key={to} to={to} current={to === current}>
              {label}
            </LinkTab>
          ))}
        </LinkTabs>
      </div>
      <div className="sm:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">
              Documents
              <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {DOCUMENTS.map(({ to, label }) => (
              <DropdownMenuItem key={to} asChild>
                <NavLink to={to} current={to === current}>
                  {label}
                </NavLink>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  )
}

/** Use the exact same ids as the published headings, including /privacy#contact. */
function Contents({ sections }: Readonly<{ sections: readonly Section[] }>) {
  return (
    <nav
      aria-label="On this page"
      className="sticky top-24 hidden max-h-[calc(100svh-8rem)] overflow-y-auto lg:block"
    >
      <p className="mb-3 font-semibold">On this page</p>
      <ol className="divide-y">
        {sections.map(({ id, title }, index) => (
          <li key={id}>
            <a
              href={`#${id}`}
              className={inlineLinkClass({ className: 'flex gap-3 px-1 py-3 text-sm' })}
            >
              <span aria-hidden className="text-muted-foreground tabular-nums">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span>{title.replace(/^\d+\.\s+/u, '')}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}

export function LegalMarkdown({
  document: { html, sections },
  current,
}: Readonly<{
  document: ReturnType<typeof renderLegalMarkdown>
  current: DocumentPath
}>) {
  return (
    <div id="document-top" className="page-wrap scroll-mt-24 px-5 pt-4 sm:px-8">
      <DocumentLinks current={current} />
      <div className="mx-auto mt-7 grid max-w-6xl items-start gap-12 lg:mt-12 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <Contents sections={sections} />
        <div className="mx-auto min-w-0 max-w-3xl">
          {/* Publication details are the first paragraph. Keep its approved copy
              and line breaks together without maintaining a second document. */}
          <article
            className="prose prose-neutral dark:prose-invert max-w-none text-foreground leading-relaxed prose-headings:scroll-mt-24 prose-headings:font-display prose-headings:text-foreground prose-h1:text-2xl prose-h1:tracking-tight sm:prose-h1:text-4xl prose-h2:text-xl sm:prose-h2:text-2xl prose-a:font-medium prose-a:text-link prose-a:underline prose-a:underline-offset-4 prose-table:block prose-table:overflow-x-auto prose-table:text-sm [&>h1+p]:rounded-xl [&>h1+p]:bg-muted [&>h1+p]:p-5 [&>h1+p]:text-sm [&>h1+p]:leading-7 [&>h1+p]:whitespace-pre-line"
            dangerouslySetInnerHTML={{ __html: html }}
          />
          <div className="mt-10 flex flex-wrap items-center gap-5 border-t pt-6 text-sm">
            {DOCUMENTS.filter(({ to }) => to !== current).map(({ to, label }) => (
              <InlineLink key={to} to={to}>
                {label}
              </InlineLink>
            ))}
            <a
              href="#document-top"
              className={inlineLinkClass({
                className: 'inline-flex items-center gap-1 sm:ml-auto',
              })}
            >
              Back to top <ArrowUp className="size-4" aria-hidden />
            </a>
          </div>
        </div>
      </div>
    </div>
  )
}
