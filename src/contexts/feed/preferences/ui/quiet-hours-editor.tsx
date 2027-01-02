import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { flushSync } from 'react-dom'
import { FormActions } from '#/components/forms/form-actions'
import { Button } from '#/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '#/components/ui/field'
import { Input } from '#/components/ui/input'

type Times = Readonly<{ start: string; end: string }>

/** What a new window starts from: a night. Nothing is stored until it is saved. */
const NEW_WINDOW: Times = { start: '22:00', end: '07:00' }

/** Equal ends are no window at all: delivery would never hold anything back. */
const sameTimes = ({ start, end }: Times) => start !== '' && start === end

/** One end of a range without the other is not a saveable window. */
const halfOpen = ({ start, end }: Times) => (start === '') !== (end === '')

/** No window, said in words. Empty time fields can be drawn with a made-up time. */
function NoQuietHours({
  ref,
  categoryLabel,
  disabled,
  onSet,
}: Readonly<{
  ref: Ref<HTMLButtonElement>
  categoryLabel: string
  disabled: boolean
  onSet: () => void
}>) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      <p className="text-sm text-muted-foreground">No quiet hours set.</p>
      <Button
        ref={ref}
        type="button"
        variant="outline"
        aria-label={`Set quiet hours for ${categoryLabel}`}
        disabled={disabled}
        onClick={onSet}
      >
        Set quiet hours
      </Button>
    </div>
  )
}

function TimeField({
  ref,
  label,
  accessibleName,
  value,
  disabled,
  onChange,
}: Readonly<{
  ref?: Ref<HTMLInputElement>
  label: string
  accessibleName: string
  value: string
  disabled: boolean
  onChange: (value: string) => void
}>) {
  const id = useId()
  return (
    <Field className="w-auto">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        ref={ref}
        id={id}
        className="w-32 min-w-0"
        type="time"
        aria-label={accessibleName}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  )
}

const differ = (one: Times, other: Times) =>
  one.start !== other.start || one.end !== other.end

/**
 * The times as typed over the window as saved. A newly saved window replaces them here:
 * mounting the editor again for it would drop the focus.
 */
function useTypedTimes(saved: Times) {
  const hasWindow = saved.start !== '' || saved.end !== ''
  const [read, setRead] = useState(saved)
  const [times, setTimes] = useState(saved)
  // Until Reset or a save, so the fields stay while both times are cleared to type others.
  const [editing, setEditing] = useState(hasWindow)
  const putBack = () => {
    setTimes(saved)
    setEditing(hasWindow)
  }
  if (differ(read, saved)) {
    setRead(saved)
    putBack()
  }
  const startNew = () => {
    setTimes(NEW_WINDOW)
    setEditing(true)
  }
  const changed = differ(times, saved)
  return { times, setTimes, editing, hasWindow, changed, putBack, startNew }
}

/** The save in flight, and the refusal of the last one. */
function useQuietHoursSave(onSave: (times: Times) => Promise<void>) {
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<unknown>(null)
  const save = async (times: Times) => {
    setRefusal(null)
    setSaving(true)
    try {
      await onSave(times)
    } catch (error) {
      setRefusal(error)
    } finally {
      setSaving(false)
    }
  }
  return { saving, refusal, save, forgetRefusal: () => setRefusal(null) }
}

/**
 * Save is disabled while it runs, and again once nothing is left to save, and a disabled
 * button drops the focus to the page. This gives the focus to `next` when the save is
 * over, unless the person has moved on by then. Call the result with the pressed Save.
 */
function useFocusAfterSave(
  busy: boolean,
  next: (save: HTMLButtonElement) => HTMLElement | null,
) {
  const pressed = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const save = pressed.current
    if (save === null || busy) return
    pressed.current = null
    const focused = document.activeElement
    if (focused === document.body || focused === save) next(save)?.focus()
  })
  return (save: HTMLButtonElement) => {
    pressed.current = save === document.activeElement ? save : null
  }
}

export function QuietHoursEditor({
  start,
  end,
  categoryLabel,
  disabled = false,
  hint,
  onSave,
}: Readonly<{
  /** The window as saved: what Reset puts back. */
  start: string | null
  end: string | null
  /** Named in every control, since each category row has its own editor. */
  categoryLabel: string
  /** Set when email delivery is unavailable for the selected property. */
  disabled?: boolean
  /** What else the times can be, said under the fields. */
  hint?: string
  /** Rejects with the refusal, which the editor shows above its actions. */
  onSave: (start: string | null, end: string | null) => Promise<void>
}>) {
  const { times, setTimes, editing, hasWindow, changed, putBack, startNew } =
    useTypedTimes({ start: start ?? '', end: end ?? '' })
  const { saving, refusal, save, forgetRefusal } = useQuietHoursSave((next) =>
    onSave(next.start || null, next.end || null),
  )
  const sameTimesHintId = useId()
  const startRef = useRef<HTMLInputElement>(null)
  const setRef = useRef<HTMLButtonElement>(null)
  const same = sameTimes(times)

  // Back to Save after a refusal, else to the first time or the button in its place.
  const keepFocus = useFocusAfterSave(saving || disabled, (pressed) =>
    changed ? pressed : (startRef.current ?? setRef.current),
  )

  // The button and the fields replace each other, so each hands the focus on.
  const startWindow = () => {
    flushSync(startNew)
    startRef.current?.focus()
  }
  const reset = () => {
    flushSync(() => {
      forgetRefusal()
      putBack()
    })
    setRef.current?.focus()
  }

  if (!editing) {
    return (
      <NoQuietHours
        ref={setRef}
        categoryLabel={categoryLabel}
        disabled={disabled}
        onSet={startWindow}
      />
    )
  }

  return (
    <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-end gap-3">
          <TimeField
            ref={startRef}
            label="Quiet from"
            accessibleName={`${categoryLabel}: Quiet from`}
            value={times.start}
            disabled={disabled}
            onChange={(value) => setTimes((current) => ({ ...current, start: value }))}
          />
          <TimeField
            label="until"
            accessibleName={`${categoryLabel}: quiet hours until`}
            value={times.end}
            disabled={disabled}
            onChange={(value) => setTimes((current) => ({ ...current, end: value }))}
          />
        </div>
        {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      </div>
      {same ? (
        <FieldDescription id={sameTimesHintId}>
          Choose different start and end times.
        </FieldDescription>
      ) : null}
      <FormActions
        // A window that was never saved can always be left again, also with empty fields.
        dirty={changed || !hasWindow}
        onReset={reset}
        error={refusal}
        pending={saving}
      >
        <Button
          type="button"
          pending={saving}
          aria-label={`Save quiet hours for ${categoryLabel}`}
          aria-describedby={same ? sameTimesHintId : undefined}
          disabled={disabled || !changed || halfOpen(times) || same}
          onClick={(event) => {
            keepFocus(event.currentTarget)
            void save(times)
          }}
        >
          Save quiet hours
        </Button>
      </FormActions>
    </div>
  )
}
