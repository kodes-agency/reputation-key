import { useBlocker } from '@tanstack/react-router'
import { useRef } from 'react'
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

/** Switching reply scopes, property or review should never silently discard edits. */
export function ReplyVoiceLeavePrompt({
  dirty,
  description = 'Your changes to reply voice will be lost.',
}: Readonly<{ dirty: boolean; description?: string }>) {
  // A confirmed leave can turn into a full page load with the editor still open; the
  // browser must not ask the same question again.
  const leaving = useRef(false)
  const blocker = useBlocker({
    shouldBlockFn: () => {
      leaving.current = false
      return dirty
    },
    enableBeforeUnload: () => dirty && !leaving.current,
    withResolver: true,
  })
  return (
    <ConfirmationDialog
      open={blocker.status === 'blocked'}
      onOpenChange={(open) => {
        if (!open) blocker.reset?.()
      }}
      title="Leave without saving?"
      description={description}
      tone="destructive"
      cancelLabel="Keep editing"
      confirmLabel="Leave and discard"
      onConfirm={() => {
        leaving.current = true
        blocker.proceed?.()
      }}
    />
  )
}
