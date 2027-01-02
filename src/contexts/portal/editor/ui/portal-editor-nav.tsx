// The editor's section list: every part of the portal page, in the order guests
// meet it, then what only managers see. Each entry is a link to the same route
// with a different `?section=`, so the browser's Back button steps between
// sections and each has an address that can be shared. That makes this a
// navigation landmark with `aria-current`, not an ARIA tablist: a tablist
// promises a panel in the same document, and the panel here is the route's.
//
// It is the reference composition of `SectionNav` (icon, label, live summary,
// group headings, a note under the list); this file only says what the editor
// puts in it. It sits in a `SectionNavLayout frame="rail"` with the section and
// its preview, and is a row above them until that space is wide enough for a
// column beside them. On a phone a row hides most of its sections, so there it is a
// plain list of its own, and an open section has one link back to that list.

import { linkOptions } from '@tanstack/react-router'
import { CircleAlert, Lock } from 'lucide-react'
import { BackLink } from '#/components/ui/back-link'
import { SectionNav } from '#/components/ui/section-nav'
import type { SectionNavItem } from '#/components/ui/section-nav-types'
import { PORTAL_EDITOR_SECTION_ICONS } from './portal-editor-section-icons'
import {
  PORTAL_EDITOR_SECTION_GROUPS,
  PORTAL_EDITOR_SECTION_LABELS,
  type PortalEditorSection,
} from './portal-editor-sections'
import type { PortalEditorSectionSummary } from './portal-editor-summary'

type Summaries = Readonly<Record<PortalEditorSection, PortalEditorSectionSummary>>

type ItemsInput = Readonly<{
  propertyId: string
  portalId: string
  guided?: boolean
  available: ReadonlyArray<PortalEditorSection>
  summaries: Summaries
}>

function SectionSummary({ summary }: Readonly<{ summary: PortalEditorSectionSummary }>) {
  return (
    <>
      {summary.locked ? <Lock className="size-3 shrink-0" aria-hidden /> : null}
      <span className="truncate">{summary.text}</span>
      {summary.attention ? (
        <span className="flex shrink-0 items-center gap-1 text-foreground">
          <span aria-hidden>·</span>
          <CircleAlert className="size-3 text-warn" aria-hidden />
          {summary.attention}
        </span>
      ) : null}
    </>
  )
}

/**
 * The strip leaves the summary out, so a section that needs something keeps an
 * amber dot there, named for assistive technology by what the summary says.
 */
function AttentionMarker({ attention }: Readonly<{ attention: string }>) {
  return (
    <>
      <span className="size-2 rounded-full bg-warn" aria-hidden />
      <span className="sr-only">{`, ${attention}`}</span>
    </>
  )
}

/** The available sections as nav items, grouped as guests meet them. */
export function portalEditorNavItems({
  propertyId,
  portalId,
  available,
  guided,
  summaries,
}: ItemsInput): ReadonlyArray<SectionNavItem> {
  return PORTAL_EDITOR_SECTION_GROUPS.flatMap((group) =>
    group.sections
      .filter((section) => available.includes(section))
      .map((section): SectionNavItem => ({
        key: section,
        // Checked against the route, which a plain `to: string` would not be.
        ...linkOptions({
          to: '/properties/$propertyId/portals/$portalId',
          params: { propertyId, portalId },
          search: {
            tab: 'page',
            section,
            ...(guided ? { guided: 'create' as const } : {}),
          },
        }),
        label: PORTAL_EDITOR_SECTION_LABELS[section],
        icon: PORTAL_EDITOR_SECTION_ICONS[section],
        summary: <SectionSummary summary={summaries[section]} />,
        ...(summaries[section].attention
          ? { marker: <AttentionMarker attention={summaries[section].attention} /> }
          : {}),
        group: group.heading,
      })),
  )
}

export function PortalEditorNav({
  active,
  canEdit,
  phone = false,
  ...input
}: ItemsInput &
  Readonly<{
    /** The open section; null while a phone shows the list and none is open. */
    active: PortalEditorSection | null
    /** The note about drafts is for someone who can make edits. */
    canEdit: boolean
    /** Draw the list alone, or the way back to it, and never the row. */
    phone?: boolean
  }>) {
  if (phone && active !== null) {
    return (
      <div className="px-4 pt-3">
        <BackLink
          flush
          label="Back to all sections"
          to="/properties/$propertyId/portals/$portalId"
          params={{ propertyId: input.propertyId, portalId: input.portalId }}
          search={{ tab: 'page' }}
        />
      </div>
    )
  }
  const nav = (
    <SectionNav
      aria-label="Editor sections"
      items={portalEditorNavItems(input)}
      current={active}
      frame={phone ? 'list' : undefined}
      footer={
        canEdit
          ? 'Edits stay in this draft until you publish. Printed codes keep working.'
          : undefined
      }
    />
  )
  return phone ? <div className="px-4 py-5">{nav}</div> : nav
}
