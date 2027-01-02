// Leaving the review while the edit of a published reply is open: the address, the
// control that leaves, and the question, shared by the stories of both editors.
import { useRouter, useRouterState } from '@tanstack/react-router'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '#/components/ui/button'

/** The review is open at this address; the list is the same one without the item. */
export const OPEN_REVIEW = '/inbox?itemId=item-1'
const LIST = '/inbox'

export function LeaveTheReview() {
  const router = useRouter()
  const address = useRouterState({ select: (state) => state.location.href })
  return (
    <>
      <Button onClick={() => router.history.push(LIST)}>Leave the review</Button>
      <output aria-label="Address">{address}</output>
    </>
  )
}

export async function expectLeavingAsksFirst(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const body = within(document.body)
  const field = canvas.getByRole('textbox', { name: 'Edit published reply' })
  const leave = () =>
    userEvent.click(canvas.getByRole('button', { name: 'Leave the review' }))
  const added = ' See you soon.'

  await userEvent.type(field, added)
  const edited = (field as HTMLTextAreaElement).value
  await expect(edited).toContain(added)
  await leave()
  const question = await body.findByRole('alertdialog', { name: 'Leave without saving?' })
  await expect(question).toHaveTextContent(
    'Your changes to the published reply will be lost.',
  )
  await userEvent.click(within(question).getByRole('button', { name: 'Keep editing' }))
  await waitFor(() => expect(body.queryByRole('alertdialog')).toBeNull())
  await expect(field).toHaveValue(edited)
  await expect(canvas.getByLabelText('Address')).toHaveTextContent(OPEN_REVIEW)

  await userEvent.type(field, '{Backspace}'.repeat(added.length))
  await leave()
  await waitFor(() =>
    expect(canvas.getByLabelText('Address')).toHaveTextContent(/^\/inbox$/),
  )
  await expect(body.queryByRole('alertdialog')).toBeNull()
}
