import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

export const resolveSubmission = async () => ({ ok: true })
export const pendingSubmission = () => new Promise<never>(() => {})

export async function expectEmailRequired(
  canvas: ReturnType<typeof within>,
  button: RegExp,
) {
  await userEvent.click(canvas.getByRole('button', { name: button }))
  expect(
    await canvas.findByText(/a valid email address is required/i),
  ).toBeInTheDocument()
}

export async function expectNativePost({
  canvasElement,
}: {
  canvasElement: HTMLElement
}) {
  // Native submissions must keep passwords out of URLs before hydration.
  await expect(canvasElement.querySelector('form')).toHaveAttribute('method', 'post')
}

// The SDK takes a bare payload, while server functions wrap theirs in data.
// Each story spells out that contract and records only its own form.
export function successfulSubmission(
  fillAndSubmit: (canvas: ReturnType<typeof within>) => Promise<void>,
  expected: unknown,
) {
  const submit = fn(resolveSubmission)
  return {
    submit,
    async play({ canvasElement }: { canvasElement: HTMLElement }) {
      submit.mockClear()
      const canvas = within(canvasElement)
      await fillAndSubmit(canvas)
      await waitFor(() => expect(submit).toHaveBeenCalledWith(expected))
      expect(canvas.queryByRole('alert')).not.toBeInTheDocument()
    },
  }
}
