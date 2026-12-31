// "Follow the parent, or set my own". The row shows what the place follows (a link to
// the owner, where there is a page for it) and what that is worth, whether the place has
// a value of its own, and one button that puts the inherited value back (or starts a
// value of its own).
//
// The row draws no editor. The value the place sets is the caller's field, beside it,
// which is enabled while `overridden`.
//
// `commit` is required, as it is on `SettingSwitchRow`:
// - `immediate`: the buttons save at once. The caller reports a refusal in a toast, and
//   `pending` keeps the button busy while the request runs.
// - `deferred`: the buttons only change what the group will save; its Save and Reset
//   carry the rest, so the row has no pending state.
import type { ReactNode } from 'react'
import { ControlSize } from '#/components/ui/control-size'
import { SegmentedControl } from '#/components/ui/segmented-control'
import { Button } from '#/components/ui/button'
import { cn } from '#/shared/class-names/utils'

type Props = Readonly<{
  /** Who owns the value that is followed: "the Organization target", "your quiet hours". Pass a link to put the owner one click away. */
  source: ReactNode
  /** What the followed value is worth, in words: "24 hours". Left out when the note says it. */
  value?: ReactNode
  /** This place has a value of its own. */
  overridden: boolean
  commit: 'immediate' | 'deferred'
  /** Put the inherited value back. */
  onInherit: () => void
  /** The button that puts the inherited value back; "Use inherited value" unless the place has better words. */
  inheritLabel?: string
  inheritAccessibleName?: string
  overrideLabel?: string
  overrideAccessibleName?: string
  /** The save behind a button is running (an `immediate` row only). */
  pending?: boolean
  disabled?: boolean
  /** A line under the status: what the followed value means here. */
  note?: ReactNode
  /** The id the note takes, for a button that names it as its description. */
  noteId?: string
  /** The other commands of the row ("Make this my default"), before the one that undoes the override. */
  children?: ReactNode
  className?: string
}> &
  (
    | Readonly<{
        variant?: 'row'
        /** Left out where editing the value is what overrides it. */
        onOverride?: () => void
      }>
    | Readonly<{
        variant: 'segmented'
        groupLabel: string
        onOverride: () => void
      }>
  )

/** What the place does with the inherited value: follows it, or has set its own. */
function InheritedStatus({
  source,
  value,
  overridden,
}: Readonly<Pick<Props, 'source' | 'value' | 'overridden'>>) {
  if (overridden) {
    return (
      <>
        Set here instead of {source}
        {value ? <> ({value})</> : null}.
      </>
    )
  }
  return (
    <>
      Follows {source}
      {value ? <>, currently {value}</> : null}.
    </>
  )
}

type Toggle = Readonly<{ label: string; name?: string; onClick: () => void }>

/**
 * The one button that swaps the state: the way back while overridden, else the way
 * in, which a row whose editor is what overrides does not offer.
 */
function toggleOf({
  overridden,
  inheritLabel = 'Use inherited value',
  inheritAccessibleName,
  onInherit,
  overrideLabel = 'Override',
  overrideAccessibleName,
  onOverride,
}: Pick<
  Props,
  | 'overridden'
  | 'inheritLabel'
  | 'inheritAccessibleName'
  | 'onInherit'
  | 'overrideLabel'
  | 'overrideAccessibleName'
  | 'onOverride'
>): Toggle | undefined {
  if (overridden) {
    return { label: inheritLabel, name: inheritAccessibleName, onClick: onInherit }
  }
  if (!onOverride) return undefined
  return { label: overrideLabel, name: overrideAccessibleName, onClick: onOverride }
}

/** The row's commands: its own, then the toggle. */
function InheritedActions({
  toggle,
  overridden,
  saving,
  disabled,
  children,
}: Readonly<{
  toggle: Toggle | undefined
  overridden: boolean
  saving: boolean
  disabled: boolean
  children: ReactNode
}>) {
  if (!children && !toggle) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {children}
      {toggle ? (
        <Button
          type="button"
          variant={overridden ? 'ghost' : 'outline'}
          size="sm"
          pending={saving}
          disabled={disabled}
          aria-label={toggle.name}
          onClick={toggle.onClick}
        >
          {toggle.label}
        </Button>
      ) : null}
    </div>
  )
}

export function InheritedSetting({
  source,
  value,
  overridden,
  commit,
  pending = false,
  disabled = false,
  note,
  noteId,
  children,
  className,
  ...toggleProps
}: Props) {
  const saving = commit === 'immediate' && pending
  const showStatus = toggleProps.variant !== 'segmented' || !overridden
  return (
    <div
      data-slot="inherited-setting"
      data-state={overridden ? 'overridden' : 'inherited'}
      data-commit={commit}
      className={cn(
        toggleProps.variant === 'segmented'
          ? 'grid min-w-0 gap-2'
          : 'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2',
        className,
      )}
    >
      {showStatus ? (
        <p className="basis-full text-sm text-muted-foreground">
          <InheritedStatus source={source} value={value} overridden={overridden} />
        </p>
      ) : null}
      {note ? (
        <p id={noteId} className="basis-full text-sm text-muted-foreground">
          {note}
        </p>
      ) : null}
      {toggleProps.variant === 'segmented' ? (
        <>
          <ControlSize value="touch">
            <SegmentedControl
              aria-label={toggleProps.groupLabel}
              aria-describedby={note ? noteId : undefined}
              disabled={disabled || saving}
              value={overridden ? 'own' : 'inherit'}
              options={[
                {
                  value: 'inherit',
                  label: toggleProps.inheritLabel ?? 'Use inherited value',
                  accessibleLabel: toggleProps.inheritAccessibleName,
                },
                {
                  value: 'own',
                  label: toggleProps.overrideLabel ?? 'Override',
                  accessibleLabel: toggleProps.overrideAccessibleName,
                },
              ]}
              onValueChange={(value) =>
                value === 'own' ? toggleProps.onOverride() : toggleProps.onInherit()
              }
            />
          </ControlSize>
          {children}
        </>
      ) : (
        <InheritedActions
          toggle={toggleOf({ overridden, ...toggleProps })}
          overridden={overridden}
          saving={saving}
          disabled={disabled}
        >
          {children}
        </InheritedActions>
      )}
    </div>
  )
}
