import { useLayoutEffect, useRef } from 'react'
import { toast } from 'sonner'
import type { Action } from '#/components/hooks/use-action'

const failures = {
  invite:
    'Couldn’t confirm the invitation. Check the invitation list before trying again.',
  cancel:
    'Couldn’t confirm the cancellation. Check the invitation list before trying again.',
  access:
    'Couldn’t confirm the access change. Check property access before trying again.',
  remove: 'Couldn’t confirm the member removal. Check the team before trying again.',
  role: 'Couldn’t confirm the role change. Check the member’s role before trying again.',
}

type Opening = string | number | null

// A submitted dialog normally explains its own failure. A refused refresh
// can remove that dialog before the command answers. Only then does a toast
// take over, without exposing details of a member we may no longer see.
export function useMemberEditorFailure(opening: Opening, kind: keyof typeof failures) {
  const active = useRef<Opening>(null)
  useLayoutEffect(() => {
    active.current = opening
    return () => {
      active.current = null
    }
  }, [opening])

  return (error: unknown): never => {
    if (opening !== null && active.current !== opening) toast.error(failures[kind])
    throw error
  }
}

export function useMemberEditorAction<Input, Output>(
  action: Action<Input, Output>,
  opening: Opening,
  kind: keyof typeof failures,
): Action<Input, Output> {
  const onFailure = useMemberEditorFailure(opening, kind)
  return Object.assign((input: Input) => action(input).catch(onFailure), action)
}
