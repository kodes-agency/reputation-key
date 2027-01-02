// Sidebar nav row markup used by ManagerNavItems.
//
// Three row shapes: a live row that links, a row that first asks which property, and
// an inert row that keeps icon and label but cannot be clicked. A row goes inert when
// the destination's capability gate (`gateControlledRoute`) would answer with the
// unavailable page, when the person may not open it, or when there is no property to
// open. Disabling here is a UI affordance, not a security boundary: the route gate and
// every server function still authorize independently (ADR 0049).
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from 'react'
import { useNavigate } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { PropertyPickerContent } from '#/components/forms/property-picker'
import { Popover, PopoverTrigger } from '#/components/ui/popover'
import {
  sortPropertiesByName,
  type PickerProperty,
} from '#/components/ui/property-search'
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from '#/components/ui/sidebar'
import { NavLink } from '#/components/ui/nav-link'

/** Destination of a live row: path plus whichever of params/search it needs. */
export type NavLinkTarget = Readonly<{
  to: string
  params?: Readonly<Record<string, string>>
  search?: true | Readonly<Record<string, string>>
}>

export function InertNavItem({
  icon: Icon,
  label,
  reason,
}: Readonly<{ icon: LucideIcon; label: string; reason: string | undefined }>) {
  // With a reason the row stays in reach of the mouse and the keyboard, or nobody
  // could read it: a `disabled` button takes neither.
  const state = reason
    ? ({
        'aria-disabled': true,
        availability: 'explained',
        tooltip: { children: reason, hidden: false },
      } as const)
    : { disabled: true }
  return (
    <SidebarMenuItem>
      <SidebarMenuButton {...state}>
        <Icon />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

const WHICH_PROPERTY = 'Which property?'

/**
 * A row that asks is a button, and a link once its property is in view: another
 * element, so the keyboard would fall to the page. The link takes the focus over,
 * if its page is the one that opened: the person may have stayed after all, or have
 * answered another row meanwhile.
 */
export function useAnsweredFocus(isLink: boolean, isCurrent: boolean) {
  const linkRef = useRef<HTMLAnchorElement>(null)
  const isAnswered = useRef(false)
  useEffect(() => {
    if (!isLink || !isAnswered.current) return
    isAnswered.current = false
    // Unless the person has gone on to something else while the page was loading.
    if (isCurrent && document.activeElement === document.body) linkRef.current?.focus()
  }, [isLink, isCurrent])
  return {
    linkRef,
    onAnswer: () => {
      isAnswered.current = true
    },
  }
}

/**
 * Asks which property before opening `propertyPath`, for a destination of one property
 * while none is in view. `children` is the row or button that asks.
 */
export function PropertyDestination({
  properties,
  propertyPath,
  onAnswer,
  children,
}: Readonly<{
  properties: readonly PickerProperty[]
  propertyPath: string
  onAnswer: () => void
  children: ReactNode
}>) {
  const [open, setOpen] = useState(false)
  const { setOpenMobile } = useSidebar()
  const navigate = useNavigate()
  function choose(propertyId: string) {
    setOpen(false)
    setOpenMobile(false)
    onAnswer()
    void navigate({ to: propertyPath, params: { propertyId } })
  }
  return (
    // Modal, or the phone menu (a modal sheet) refuses to let the list scroll.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PropertyPickerContent
        groups={[
          sortPropertiesByName(properties).map(({ id, name }) => ({
            value: id,
            label: name,
          })),
        ]}
        activeValue={null}
        heading={WHICH_PROPERTY}
        onSelect={choose}
      />
    </Popover>
  )
}

export function ChooserNavItem({
  icon: Icon,
  label,
  ...question
}: Readonly<{ icon: LucideIcon; label: string }> &
  Omit<ComponentProps<typeof PropertyDestination>, 'children'>) {
  return (
    <SidebarMenuItem>
      <PropertyDestination {...question}>
        <SidebarMenuButton tooltip={label}>
          <Icon />
          <span>{label}</span>
        </SidebarMenuButton>
      </PropertyDestination>
    </SidebarMenuItem>
  )
}

export function LinkNavItem({
  icon: Icon,
  label,
  isActive,
  link,
  linkRef,
  badge,
}: Readonly<{
  icon: LucideIcon
  label: string
  isActive: boolean
  link: NavLinkTarget
  linkRef: Ref<HTMLAnchorElement>
  /** Optional trailing slot (counts, alerts); omitted renders nothing. */
  badge?: ReactNode
}>) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={isActive} tooltip={label}>
        <NavLink {...link} ref={linkRef} current={isActive}>
          <Icon />
          <span>{label}</span>
        </NavLink>
      </SidebarMenuButton>
      {badge}
    </SidebarMenuItem>
  )
}
