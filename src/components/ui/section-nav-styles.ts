// The class lists of a SectionNav, per frame and per slot.
//
// A nav is a strip (one scrolling row) that becomes a list (a column) once its
// container is wide enough, or, in the `list` frame, a list at every width. Tailwind finds a class only when it is written out
// whole, so each slot is one string: the row's classes, then each list class
// behind the container variant.
//
// Frames: `rail` is a full-bleed workspace (bordered 18rem column that stays in
// view, from an 80rem container); `inline` is a page's own content (14rem column
// beside the content, from a 48rem container; the strip scrolls to the screen edge);
// `list` (a page that is itself the list, with no content beside it and no strip).
import { PAGE_GUTTER_BLEED_PHONE, PAGE_GUTTER_X } from '#/components/layout/page-shell'

export type SectionNavFrame = 'rail' | 'inline' | 'list'
/** The frames with content beside the nav, which a `SectionNavLayout` lays out. */
export type SectionNavLayoutFrame = Exclude<SectionNavFrame, 'list'>
export type SectionNavSlot =
  | 'nav'
  | 'scroller'
  | 'heading'
  | 'list'
  | 'summary'
  | 'marker'
  | 'footer'

type FrameStyles = Readonly<Record<SectionNavSlot, string>>

/** The slots that are the same in both frames bar the container variant. */
const SHARED = {
  heading: 'px-3 pb-1 text-xs font-medium text-muted-foreground',
  list: 'flex gap-1',
} as const

export const SECTION_NAV_STYLES: Readonly<Record<SectionNavFrame, FrameStyles>> = {
  rail: {
    nav: 'border-b @7xl:w-72 @7xl:shrink-0 @7xl:self-stretch @7xl:border-r @7xl:border-b-0',
    scroller: `relative flex scroll-px-6 ${PAGE_GUTTER_X} gap-1 overflow-x-auto py-2 [scrollbar-width:none] @7xl:sticky @7xl:top-0 @7xl:flex-col @7xl:gap-5 @7xl:px-3 @7xl:py-5`,
    heading: `${SHARED.heading} hidden @7xl:block`,
    list: `${SHARED.list} @7xl:flex-col`,
    summary:
      'items-center gap-1 truncate text-xs font-normal text-muted-foreground hidden @7xl:flex',
    // The strip's stand-in for what a summary flags: drawn where the summary is
    // left out, left out where it is drawn.
    marker: 'flex shrink-0 items-center @7xl:hidden',
    footer: 'px-3 text-xs text-muted-foreground hidden @7xl:block',
  },
  inline: {
    nav: 'min-w-0 @3xl:sticky @3xl:top-(--app-top-bar-height)',
    scroller: `relative -mx-1 flex scroll-px-6 overflow-x-auto px-1 py-1 ${PAGE_GUTTER_BLEED_PHONE} gap-1 [scrollbar-width:none] @3xl:flex-col @3xl:gap-5`,
    heading: `${SHARED.heading} hidden @3xl:block`,
    list: `${SHARED.list} @3xl:flex-col`,
    summary: 'text-xs font-normal text-muted-foreground hidden @3xl:block',
    marker: 'flex shrink-0 items-center @3xl:hidden',
    footer: 'text-xs text-muted-foreground hidden @3xl:block',
  },
  list: {
    nav: 'min-w-0',
    scroller: 'flex flex-col gap-5',
    heading: SHARED.heading,
    list: 'flex flex-col gap-1',
    summary: 'flex items-center gap-1 truncate text-xs font-normal text-muted-foreground',
    marker: 'hidden',
    footer: 'px-3 text-xs text-muted-foreground',
  },
}

/**
 * The container the nav and its content sit in: the outer element declares it (a
 * container cannot restyle itself), the inner one is the layout that changes with
 * its width. The nav's classes wait for the same width.
 */
export const SECTION_NAV_LAYOUT: Readonly<
  Record<SectionNavLayoutFrame, Readonly<{ outer: string; inner: string }>>
> = {
  rail: {
    outer: 'flex min-h-full flex-col',
    inner: 'flex flex-1 flex-col @7xl:flex-row',
  },
  inline: {
    outer: '',
    inner: 'grid gap-6 @3xl:grid-cols-[14rem_minmax(0,1fr)] @3xl:items-start',
  },
}

/** The whole class list of one slot. */
export function sectionNavClasses(frame: SectionNavFrame, slot: SectionNavSlot): string {
  return SECTION_NAV_STYLES[frame][slot]
}

/**
 * A row (and its icon) wears the same classes in every frame, so the active fill,
 * hover and focus are one recipe. The fill is the main sidebar's accent-muted one and
 * is drawn from the `aria-current` the nav sets, so what is shown and what is
 * announced cannot differ. Height: the touch token (44px, 36px in a compact
 * workspace) below `md`; from `md` a rail's rows keep it (they are touch targets on
 * a tablet strip) and an inline nav's are 36px.
 */
export const SECTION_NAV_ROW =
  'group focus-ring flex items-center gap-3 rounded-md px-3 py-2 text-sm text-foreground transition-colors hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:hover:bg-accent'

export const SECTION_NAV_ROW_HEIGHT: Readonly<Record<SectionNavFrame, string>> = {
  rail: 'min-h-(--control-touch) min-w-(--control-touch)',
  inline: 'min-h-9 max-md:min-h-(--control-touch) max-md:min-w-(--control-touch)',
  list: 'min-h-(--control-touch) min-w-(--control-touch)',
}

export const SECTION_NAV_ICON =
  'size-4 shrink-0 text-muted-foreground group-aria-[current=page]:text-(--accent)'
