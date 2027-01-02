// What the period control's stories share, whatever profile they run under: a
// harness that turns a pick into the selection the page would ask for, and the
// phone walk that opens both sheets. Stories only.
import { useState, type ComponentType } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { PeriodSelection } from '#/components/ui/period-control-words'

type SelectableProps = PeriodSelection & {
  onChange: (next: PeriodSelection) => void
}

/** Controlled the way a page is: a pick becomes the selection it asks for. */
export function SelectedControl<Props extends SelectableProps>({
  Control,
  props,
}: Readonly<{ Control: ComponentType<Props>; props: Props }>) {
  const [selection, setSelection] = useState<PeriodSelection>({
    period: props.period,
    compare: props.compare,
  })
  return (
    <>
      <Control {...props} {...selection} onChange={setSelection} />
      <output className="sr-only" data-testid="selection">
        {`${selection.period} ${selection.compare}`}
      </output>
    </>
  )
}

/** Opens the range sheet, picks 3 months, then opens the compare sheet and returns it. */
export async function openPhoneSheets(canvasElement: HTMLElement) {
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(
    body.getByRole('button', { name: 'Time range: 28 days. Change', hidden: true }),
  )
  const sheet = await body.findByRole('dialog')
  expect(within(sheet).getByRole('radio', { name: /3 months/ })).toBeVisible()
  await userEvent.click(within(sheet).getByRole('radio', { name: /3 months/ }))
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
  await waitFor(() =>
    expect(body.getByTestId('selection')).toHaveTextContent('91d previous'),
  )
  await userEvent.click(
    body.getByRole('button', {
      name: 'Compare with: Previous period. Change',
      hidden: true,
    }),
  )
  return within(await body.findByRole('dialog'))
}

/** The range button spins while the control keeps naming 28 days. */
export function expectRangeLoading(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  expect(
    canvas
      .getByRole('button', { name: 'Time range: 28 days. Change', hidden: true })
      .querySelector('.animate-spin'),
  ).not.toBeNull()
  expect(canvas.getByRole('region', { name: 'Period', hidden: true })).toHaveAttribute(
    'aria-busy',
    'true',
  )
}
