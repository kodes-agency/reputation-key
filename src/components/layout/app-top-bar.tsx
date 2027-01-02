import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { Ellipsis, LogOut, MessageSquareText } from 'lucide-react'
import { useWorkspaceAccounts } from './settings-sidebar'
import { SidebarMenuButton, SidebarTrigger, useSidebar } from '#/components/ui/sidebar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { BackLink } from '#/components/ui/back-link'
import { useSignOut } from '#/components/hooks/use-sign-out'
import { NotificationPanel } from '#/contexts/feed/feed/ui/notification-panel'
import type { NotificationServerFns } from '#/contexts/feed/feed/ui/types'
import { useThemeMode } from '#/components/hooks/use-theme-mode'
import { ThemeModeMenuControl } from '#/components/layout/theme-mode-menu-control'
import { BetaFeedbackLauncher } from '#/contexts/identity/feedback/ui/beta-feedback-launcher'
import type {
  ListMyBetaFeedback,
  SubmitBetaFeedback,
} from '#/contexts/identity/feedback/ui/beta-feedback-form-context'
import { IconButton } from '#/components/ui/icon-button'
import { cn } from '#/shared/class-names/utils'
import { lazy, Suspense, useEffect, useId, useState } from 'react'
import type { ProductUpdatesClientGetter } from '#/shared/whats-new/types'
import {
  AccountButtonUpdatesDot,
  WhatsNewMenuItem,
} from '#/contexts/identity/updates/ui/whats-new-menu-item'

const ProductUpdatesIdle = lazy(
  () => import('#/contexts/identity/updates/ui/product-updates-idle'),
)

/**
 * One line of the bar. Where the phone says something else, both are drawn and CSS
 * picks, as it does for the page's title, so a wrong width guess on the server
 * cannot show the other one.
 */
function BarLine({
  text,
  phoneText = text,
  className,
}: Readonly<{ text: string; phoneText?: string; className: string }>) {
  if (phoneText === text) return <span className={className}>{text}</span>
  return (
    <>
      <span className={`${className} md:hidden`}>{phoneText}</span>
      <span className={`${className} max-md:hidden`}>{text}</span>
    </>
  )
}

type Props = Readonly<{
  user: { id: string; name: string; email: string; image: string | null }
  organizationId: string
  notificationFns: NotificationServerFns
  submitBetaFeedback?: SubmitBetaFeedback
  /** Whether the shell draws a sidebar for this person; with none, the trigger is not drawn either. */
  hasSidebar?: boolean
  workspace?:
    | {
        mayReport: boolean
        propertyCount: number
        /** Without one the line reads "All properties"; `null` draws no line. */
        propertyName: string | null | undefined
        title: string
        feedbackTrigger: React.RefObject<HTMLButtonElement | null>
        /** What the bar says below md, where it is the page's heading. */
        phone?: Readonly<{
          title: string
          /** An account page's group, drawn in place of a property name. */
          group: string | undefined
          back: Readonly<{ to: string; label: string }> | null
        }>
      }
    | undefined
  /**
   * The page is a full-bleed surface: the phone bar is 44 px and not 52 px, so the
   * 8 px belong to the list or the work under it.
   */
  isFullBleed?: boolean
  listBetaFeedback?: ListMyBetaFeedback
  getProductUpdatesClient?: ProductUpdatesClientGetter
}>

export function AppTopBar({
  user,
  organizationId,
  notificationFns,
  submitBetaFeedback,
  hasSidebar = true,
  workspace,
  isFullBleed = false,
  listBetaFeedback,
  getProductUpdatesClient,
}: Props) {
  const { isMobile } = useSidebar()
  const phone = workspace?.phone
  const back = isMobile ? phone?.back : null
  // Mounted as long as the shell is, so it keeps the document in step with the
  // stored theme (and the device in System mode); the menu's control mounts only while open.
  useThemeMode()
  return (
    // Below md the bar is 44 px on a full-bleed page (`isFullBleed`) and not 52 px, so
    // that the 8 px belong to the list or the work under it; other pages keep 52 px.
    // From md the bar is 56 px. Controls are 44 px on a phone, and the two edge ghost
    // buttons are pulled out by half of (44 - glyph) so the glyph sits on the 16 px
    // gutter: the trigger's 16 px glyph by 14 px, the account button's 28 px circle by
    // 8 px. The sidebar trigger shows on every page from md up; on a phone a page with
    // a parent has a back arrow in its place. The progress bar lies on the bar's lower
    // edge, which is why the header is positioned.
    <header
      data-full-bleed={isFullBleed ? 'true' : undefined}
      className="sticky top-0 z-20 flex h-(--app-top-bar-height) shrink-0 items-center gap-2 border-b bg-card px-4 md:rounded-t-2xl md:px-5"
    >
      {back ? (
        <BackLink to={back.to as never} label={back.label} iconBelow="md" flush />
      ) : (
        hasSidebar && <SidebarTrigger className="-ml-1 max-md:-ml-3.5" />
      )}

      <div className="flex min-w-0 flex-1 flex-col justify-center lg:flex-row lg:items-center lg:gap-4">
        <BarLine
          // Alone in the bar, a long title takes the second line.
          className={cn(
            'text-sm font-semibold lg:flex-1',
            workspace?.propertyName === null ? 'line-clamp-2 leading-tight' : 'truncate',
          )}
          text={workspace?.title ?? ''}
          phoneText={phone?.title}
        />
        {workspace && workspace.propertyName !== null && (
          <BarLine
            className="truncate text-xs text-muted-foreground lg:max-w-[40%] lg:border-r lg:pr-4 lg:text-sm"
            text={workspace.propertyName ?? 'All properties'}
            phoneText={phone?.group}
          />
        )}
      </div>

      {/* Notifications + User menu */}
      {submitBetaFeedback && (
        <BetaFeedbackLauncher
          submitFeedback={submitBetaFeedback}
          listFeedback={listBetaFeedback}
          triggerRef={workspace?.feedbackTrigger}
        />
      )}
      <NotificationPanel
        scope={{ userId: user.id, organizationId }}
        notificationFns={notificationFns}
        organizationId={organizationId}
      />
      {(!workspace || isMobile) && (
        <AccountMenu
          user={user}
          getProductUpdatesClient={getProductUpdatesClient}
          workspace={workspace}
        />
      )}

      {getProductUpdatesClient && (
        <Suspense fallback={null}>
          <ProductUpdatesIdle
            userId={user.id}
            organizationId={organizationId}
            getClient={getProductUpdatesClient}
          />
        </Suspense>
      )}
      <RouteProgress />
    </header>
  )
}

function AccountLinks({ count }: Readonly<{ count: number }>) {
  const links = useWorkspaceAccounts(count)
  return (
    <>
      {links.map((item, index) => (
        <div key={item.key}>
          {links[index - 1]?.group !== item.group && (
            <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
              {item.group}
            </div>
          )}
          <DropdownMenuItem asChild>
            <Link to={item.to}>
              <item.icon />
              {item.label}
            </Link>
          </DropdownMenuItem>
        </div>
      ))}
      <DropdownMenuSeparator />
    </>
  )
}

export function AccountMenu({
  user,
  getProductUpdatesClient,
  workspace,
  rail = false,
}: Readonly<{
  user: Props['user']
  getProductUpdatesClient: Props['getProductUpdatesClient']
  workspace: Props['workspace']
  rail?: boolean
}>) {
  const navigate = useNavigate()
  const { setOpenMobile } = useSidebar()
  const signOut = useSignOut({ onSignedOut: () => navigate({ to: '/login' }) })
  // Names the "New updates" hint the account button points at when it shows its dot.
  const updatesHintId = useId()
  const initials = user.name
    ? user.name
        .split(' ')
        .map((w) => w[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : 'U'

  const avatar = (
    <span className="relative shrink-0">
      {user.image ? (
        <img src={user.image} alt="" className="size-7 rounded-full object-cover" />
      ) : (
        <span className="flex size-7 items-center justify-center rounded-full bg-accent text-[10px] font-semibold text-primary">
          {initials}
        </span>
      )}
      {getProductUpdatesClient && (
        <AccountButtonUpdatesDot
          getClient={getProductUpdatesClient}
          hintId={updatesHintId}
        />
      )}
    </span>
  )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {rail ? (
          <SidebarMenuButton
            aria-label="Account menu"
            aria-describedby={getProductUpdatesClient ? updatesHintId : undefined}
            size="account"
            tooltip="Account menu"
          >
            {avatar}
            <span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">
              {user.name}
            </span>
            <Ellipsis className="group-data-[collapsible=icon]:hidden" />
          </SidebarMenuButton>
        ) : (
          <IconButton
            variant="ghost"
            size="icon-sm"
            className="relative rounded-full max-md:-mr-2"
            label="Account menu"
            aria-describedby={getProductUpdatesClient ? updatesHintId : undefined}
          >
            {avatar}
          </IconButton>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={rail ? 'start' : 'end'}
        side={rail ? 'top' : 'bottom'}
        className="w-[min(20rem,calc(100vw-2rem))]"
      >
        <div className="px-2 py-1.5">
          <p className="text-sm font-medium">{user.name}</p>
          <p className="text-xs text-muted-foreground truncate">{user.email}</p>
        </div>
        <DropdownMenuSeparator />
        {workspace && <AccountLinks count={workspace.propertyCount} />}
        <ThemeModeMenuControl />
        {getProductUpdatesClient && (
          <WhatsNewMenuItem getClient={getProductUpdatesClient} />
        )}
        {workspace?.mayReport && (
          <DropdownMenuItem
            onSelect={() => {
              setOpenMobile(false)
              workspace.feedbackTrigger.current?.click()
            }}
          >
            <MessageSquareText />
            Send feedback
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={signOut.isPending}
          onClick={() => void signOut().catch(() => undefined)}
        >
          <LogOut className="size-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** How long a navigation may take before the bar appears, so fast clicks stay calm. */
export const ROUTE_PROGRESS_DELAY_MS = 150

/** Calls `show` once `delayMs` has passed, unless the returned cancel runs first. */
export function showAfterDelay(show: () => void, delayMs: number): () => void {
  const timer = setTimeout(show, delayMs)
  return () => clearTimeout(timer)
}

/**
 * A 2 px bar on the top bar's lower edge while the router loads the next page.
 * Decoration, so hidden from assistive technology. It moves with `transform`
 * only; under reduced motion it is a still bar.
 */
function RouteProgress() {
  const isPending = useRouterState({ select: (s) => s.status === 'pending' })
  const [isShown, setIsShown] = useState(false)

  useEffect(() => {
    if (!isPending) return undefined
    const cancel = showAfterDelay(() => setIsShown(true), ROUTE_PROGRESS_DELAY_MS)
    return () => {
      cancel()
      setIsShown(false)
    }
  }, [isPending])

  if (!isPending || !isShown) return null

  return (
    <div
      aria-hidden="true"
      data-slot="route-progress"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden"
    >
      <div className="h-full w-1/3 animate-route-progress bg-primary motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-60" />
    </div>
  )
}
