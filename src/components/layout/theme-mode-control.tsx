import { useId } from 'react'
import { Moon } from 'lucide-react'
import { useThemeMode, type ThemeMode } from '#/components/hooks/use-theme-mode'
import { SegmentedControl } from '#/components/ui/segmented-control'
import { Label } from '#/components/ui/label'
import { RadioGroup, RadioGroupItem } from '#/components/ui/radio-group'
import { cn } from '#/shared/class-names/utils'
import { THEME_MODE_DETAILS, THEME_MODE_OPTIONS } from './theme-mode-options'

type Props = Readonly<{
  /** A visible label. Without one the control names itself "Theme". */
  labelledBy?: string
  /** The Preferences page has room to illustrate each choice. */
  previews?: boolean
}>

function ThemePreview({ mode }: Readonly<{ mode: ThemeMode }>) {
  return (
    <span
      aria-hidden
      className={cn(
        'relative hidden aspect-video w-full items-center gap-3 rounded-lg p-2 sm:flex',
        mode === 'dark'
          ? 'bg-foreground text-background dark:bg-background dark:text-foreground'
          : 'bg-muted text-foreground dark:bg-foreground dark:text-background',
      )}
    >
      <span className="grid w-1/4 gap-1">
        <span className="h-1 w-2/3 rounded-full bg-current/80" />
        <span className="h-1 rounded-full bg-current/25" />
        <span className="h-1 rounded-full bg-current/25" />
        <span className="h-1 rounded-full bg-current/25" />
      </span>
      <span
        className={cn(
          'flex h-full flex-1 flex-col gap-1 rounded-md p-2',
          mode === 'dark' ? 'bg-current/10' : 'bg-card dark:bg-current/10',
        )}
      >
        <span className="mb-1 h-1 w-1/3 rounded-full bg-current/80" />
        <span className="h-1 rounded-full bg-current/15" />
        <span className="h-1 rounded-full bg-current/15" />
      </span>
      {mode === 'auto' ? (
        <span className="absolute right-2 bottom-2 rounded-md bg-primary p-1 text-primary-foreground">
          <Moon className="size-4" />
        </span>
      ) : null}
    </span>
  )
}

/** Both layouts and the account menu use the same stored modes and choice order. */
export function ThemeModeControl({ labelledBy, previews = false }: Props) {
  const { mode, setMode } = useThemeMode()
  const id = useId()
  const naming =
    labelledBy === undefined
      ? ({ 'aria-label': 'Theme' } as const)
      : ({ 'aria-labelledby': labelledBy } as const)
  const choose = (next: string) => {
    const selected = THEME_MODE_OPTIONS.find((option) => option.value === next)
    if (selected) setMode(selected.value)
  }
  if (previews)
    return (
      <RadioGroup
        {...naming}
        value={mode}
        onValueChange={choose}
        className="sm:grid-cols-3"
      >
        {THEME_MODE_OPTIONS.map(({ value, label }) => {
          const Icon = THEME_MODE_DETAILS[value].icon
          const itemId = `${id}-${value}`
          return (
            <div
              key={value}
              className="relative rounded-xl border has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:ring-1 has-[[data-state=checked]]:ring-primary"
            >
              <Label
                htmlFor={itemId}
                className="flex cursor-pointer flex-col items-start gap-4 p-4"
              >
                <ThemePreview mode={value} />
                <span className="flex items-center gap-2 pr-6">
                  <Icon aria-hidden className="size-4" />
                  {label}
                </span>
              </Label>
              <RadioGroupItem
                touch
                value={value}
                id={itemId}
                className="absolute right-4 bottom-4"
              />
            </div>
          )
        })}
      </RadioGroup>
    )
  return (
    <SegmentedControl
      {...naming}
      value={mode}
      onValueChange={choose}
      options={THEME_MODE_OPTIONS}
    />
  )
}
