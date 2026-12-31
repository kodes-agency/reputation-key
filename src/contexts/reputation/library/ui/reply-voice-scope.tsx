import { useBlocker } from '@tanstack/react-router'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { LinkTab, LinkTabs } from '#/components/ui/link-tabs'

/** Property context only tells us where to return. It never scopes an account read. */
export function ReplyVoiceScope({
  propertyId,
  active,
}: Readonly<{ propertyId: string; active: 'account' | 'property' }>) {
  return (
    <LinkTabs aria-label="Reply voice scope">
      <LinkTab
        to="/properties/$propertyId/settings/replies"
        params={{ propertyId }}
        current={active === 'property'}
      >
        This property
      </LinkTab>
      <LinkTab to="/settings/reply-voice" current={active === 'account'}>
        All properties
      </LinkTab>
    </LinkTabs>
  )
}

/** Switching reply scopes or changing property should never silently discard edits. */
export function ReplyVoiceLeavePrompt({ dirty }: Readonly<{ dirty: boolean }>) {
  const blocker = useBlocker({
    shouldBlockFn: () => dirty,
    enableBeforeUnload: dirty,
    withResolver: true,
  })
  return (
    <ConfirmationDialog
      open={blocker.status === 'blocked'}
      onOpenChange={(open) => {
        if (!open) blocker.reset?.()
      }}
      title="Leave without saving?"
      description="Your changes to reply voice will be lost."
      tone="destructive"
      cancelLabel="Keep editing"
      confirmLabel="Leave and discard"
      onConfirm={() => blocker.proceed?.()}
    />
  )
}
