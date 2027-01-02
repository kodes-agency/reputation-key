// The Inbox's property select: whose work the queues below are counting. It sits
// above the queues, because the scope decides their counts: in the rail, and in the
// queue button's sheet below the desktop floor, where there is no rail. Each option
// counts the queue in view, so where the backlog sits is one click away.
import { useState } from 'react'
import { Building2, ChevronsUpDown } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Popover, PopoverTrigger } from '#/components/ui/popover'
import {
  PropertyPickerContent,
  type PropertyPickerOption,
} from '#/components/forms/property-picker'
import type { InboxQueue } from '#/contexts/reputation/public-api'
import { scopeCount, type InboxPropertyScope } from './inbox-property-scope'
import { queueLabel } from './inbox-queues'
import type { InboxServerFns } from './types'
import { useInboxPropertyCounts } from './use-inbox-property-scope'

/** cmdk value for the organization-wide scope; property ids are UUIDs. */
const ALL_PROPERTIES = 'all'

type Props = Readonly<{
  scope: InboxPropertyScope
  /** The scope in view, as the trigger names it. */
  scopeLabel: string
  /** The queue in view: its counts fill the list. */
  queue: InboxQueue
  /** Reply stages are available; without them the reply queue reads "Open". */
  hasReplyStages?: boolean
  getInboxPropertyCounts: InboxServerFns['getInboxPropertyCounts']
  /** A property was chosen, also the one in view: the sheet around the select closes. */
  onChosen?: () => void
}>

export function InboxPropertySelect({
  scope,
  scopeLabel,
  queue,
  hasReplyStages = true,
  getInboxPropertyCounts,
  onChosen,
}: Props) {
  const [open, setOpen] = useState(false)
  const counts = useInboxPropertyCounts(queue, open, getInboxPropertyCounts)
  const choose = (value: string) => {
    setOpen(false)
    onChosen?.()
    scope.onSelect(value === ALL_PROPERTIES ? null : value)
  }

  const allProperties: PropertyPickerOption[] = scope.includeAll
    ? [
        {
          value: ALL_PROPERTIES,
          label: 'All properties',
          count: scopeCount(counts, null),
          glyph: <Building2 aria-hidden="true" />,
        },
      ]
    : []
  const groups = [
    ...(allProperties.length > 0 ? [allProperties] : []),
    scope.properties.map((property) => ({
      value: property.id,
      label: property.name,
      count: scopeCount(counts, property.id),
    })),
  ]

  return (
    // The sheet lets nothing outside it scroll, and the open list is outside it: as a
    // modal of its own, the list scrolls.
    <Popover modal={onChosen !== undefined} open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full justify-between gap-2 text-[13px] font-medium"
          role="combobox"
          aria-label={`Property: ${scopeLabel}`}
          aria-expanded={open}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Building2 className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{scopeLabel}</span>
          </span>
          <ChevronsUpDown aria-hidden="true" className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PropertyPickerContent
        groups={groups}
        activeValue={scope.activePropertyId ?? ALL_PROPERTIES}
        heading={`${queueLabel(queue, hasReplyStages)} by property`}
        onSelect={choose}
      />
    </Popover>
  )
}
