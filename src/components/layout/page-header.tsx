import { Children, createContext, use, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { cn } from '#/shared/class-names/utils'
import { Skeleton } from '#/components/ui/skeleton'
import { DotSeparated } from '#/components/ui/dot-separated'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '#/components/ui/breadcrumb'

export type Crumb = Readonly<{ label: string; to?: string }>

/** True where the shell's phone bar names the page */
export const PhoneBarContext = createContext(false)

type Props = Readonly<{
  /**
   * What the page is, or the name of the entity it is about. The page's one `h1`,
   * read but not drawn under a phone bar that names the page.
   */
  title: string
  /**
   * Set it where the title says more than the bar, that is the name of a goal or a
   * group, or the question of a step.
   */
  titleOnPhone?: boolean
  /**
   * Where you are and what state it is in, one quiet line under the title: the Property
   * the page is about, a count ("3 properties"), a status Badge. Each item is one fact;
   * the header puts the dot between them. Not a sentence of help (`description`).
   */
  meta?: readonly ReactNode[]
  /** One sentence of purpose or help, and nothing else: no count, no name, no status. */
  description?: string
  /**
   * Breadcrumb trail; the last item renders as the current page. Every crumb above
   * it links (build it with `trailCrumbs`, `page-identity`). A page goes up through
   * these: there is no separate back link. Not drawn under a phone bar, whose own
   * back arrow is the way up there.
   */
  breadcrumbs?: readonly Crumb[]
  /** Primary-action slot, right-aligned. */
  actions?: ReactNode
  /** A compact explanation alongside the title, separate from primary actions. */
  titleAside?: ReactNode
  /**
   * For the page's loading state only: bars where the loaded header draws its
   * meta and description lines (20 px each), so the content below starts where
   * it will once the page has arrived.
   */
  placeholderLines?: 1 | 2
  className?: string
}>

function HeaderTrail({
  crumbs,
  hiddenOnPhone,
}: Readonly<{ crumbs: readonly Crumb[]; hiddenOnPhone: boolean }>) {
  return (
    <Breadcrumb className={cn(hiddenOnPhone && 'max-md:hidden')}>
      <BreadcrumbList>
        {crumbs.map((c, i) => (
          <BreadcrumbItem key={i}>
            {i > 0 && <BreadcrumbSeparator />}
            {i === crumbs.length - 1 ? (
              <BreadcrumbPage>{c.label}</BreadcrumbPage>
            ) : c.to ? (
              <BreadcrumbLink asChild>
                <Link to={c.to as never}>{c.label}</Link>
              </BreadcrumbLink>
            ) : (
              <span>{c.label}</span>
            )}
          </BreadcrumbItem>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
}

/**
 * Canonical page header: breadcrumb trail, title, meta line, description, and a
 * primary-action slot. Each slot has one job (see `Props`), so the line under a
 * title reads the same kind of thing on every page.
 */
export function PageHeader({
  title,
  titleOnPhone,
  meta,
  description,
  breadcrumbs,
  actions,
  titleAside,
  placeholderLines,
  className,
}: Props) {
  const metaItems = Children.toArray(meta)
  const barNamesPage = use(PhoneBarContext)
  const hidesTitle = barNamesPage && !titleOnPhone
  // With nothing but what the bar already says, the header would only leave a gap.
  const holdsOnlyTitle =
    !metaItems.length && !description && !actions && !titleAside && !placeholderLines
  return (
    <div
      className={cn(
        'space-y-3',
        hidesTitle && holdsOnlyTitle && 'max-md:sr-only',
        className,
      )}
    >
      {breadcrumbs?.length ? (
        <HeaderTrail crumbs={breadcrumbs} hiddenOnPhone={barNamesPage} />
      ) : null}
      <div
        className={cn(
          'flex flex-wrap items-start justify-between gap-3',
          // Without a drawn title the meta line stands level with the actions.
          hidesTitle && 'max-md:items-center',
          titleAside && 'md:flex-nowrap',
        )}
      >
        <div
          className={cn(
            'space-y-1',
            titleAside && (hidesTitle ? 'min-w-0' : 'min-w-0 max-md:w-full'),
          )}
        >
          <div
            className={cn(
              'flex items-center justify-between gap-2',
              // A title that is not drawn leaves no gap above the meta line either.
              hidesTitle && !titleAside && 'max-md:mb-0',
            )}
          >
            <h1
              className={cn(
                'font-display text-2xl font-bold tracking-tight md:text-[1.875rem] md:leading-10',
                hidesTitle && 'max-md:sr-only',
              )}
            >
              {title}
            </h1>
            {titleAside}
          </div>
          {metaItems.length ? (
            <p data-slot="page-header-meta" className="text-sm text-muted-foreground">
              <DotSeparated items={metaItems} />
            </p>
          ) : null}
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
          {placeholderLines ? (
            <>
              <Skeleton className="h-5 w-72 max-w-full" />
              {placeholderLines === 2 && <Skeleton className="h-5 w-56 max-w-full" />}
            </>
          ) : null}
        </div>
        {actions && (
          <div
            data-slot="page-header-actions"
            className="flex shrink-0 flex-wrap items-center gap-2 max-md:min-w-0 max-md:shrink"
          >
            {actions}
          </div>
        )}
      </div>
    </div>
  )
}
