// The /notifications page's filter: Needs you, Updates and All, drawn as the same
// underline as every page-level view switch. Each option is a search value of the
// route (`?filter=`), so the filter is a `LinkTabs` (decision 7 of the UI
// consistency plan): a filtered view has an address, a reload or a shared link
// reads the same feed, and Back steps between the filters as it does between
// People's views. It is a navigation landmark with `aria-current`, not an ARIA
// tablist, because the feed below is the route's, and the property filter beside
// it travels with the link.
//
// Choosing is a link, so a keyboard user passing one does not start a server read
// for it: arrows are not a thing here, Tab moves between links and Enter follows
// one. (The Radix tablist this replaced needed `activationMode="manual"` for that.)
import type { ReactNode } from 'react'
import { LinkTab, LinkTabs } from '#/components/ui/link-tabs'
import { NOTIFICATION_FILTERS, type NotificationFilter } from './notification-filters'

type Props = Readonly<{
  /** The filter the page is on, which is the route's `filter`. */
  value: NotificationFilter
  /** The feed for `value`. */
  actions?: ReactNode
  children: ReactNode
  className?: string
}>

export function NotificationFilterTabs({ value, children, className, actions }: Props) {
  return (
    <div className={className}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <LinkTabs aria-label="Filter notifications" className="min-w-0 flex-[1_1_15rem]">
          {NOTIFICATION_FILTERS.map((option) => (
            <LinkTab
              key={option.value}
              to="/notifications"
              search={(previous) => ({ ...previous, filter: option.value })}
              current={option.value === value}
            >
              {option.label}
            </LinkTab>
          ))}
        </LinkTabs>
        {actions ? (
          // With no action showing it is not a flex item at all: an empty one still
          // takes the gap, and the tabs' line would stop short of the list's edge.
          <div className="flex flex-wrap items-center not-has-[>:not([hidden])]:hidden">
            {actions}
          </div>
        ) : null}
      </div>
      {children}
    </div>
  )
}
