import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { RowButton } from '#/components/ui/button-layouts'
import { ROW_LINK_SURFACE } from '#/components/ui/row-link'
import { cn } from '#/shared/class-names/utils'

// Square, so that the rules between the rows run straight to both edges.
const INNER = 'flex w-full items-center gap-3 rounded-none py-3 text-left'

/** A link that is a whole row. */
export const GOAL_ACTION_LINK = cn(INNER, ROW_LINK_SURFACE)

type WordsProps = Readonly<{ icon: ReactNode; title: string; note: string | null }>

/** What the row says, inside the goal's link or the button below. */
export function GoalActionWords({ icon, title, note }: WordsProps) {
  return (
    <>
      <span aria-hidden="true" className="shrink-0">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-base font-semibold">{title}</span>
        {note === null ? null : (
          <span className="text-sm font-normal text-muted-foreground">{note}</span>
        )}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
    </>
  )
}

/** A way to something on this page: the sheet that changes the plan or the number. */
export function GoalActionButton({
  onClick,
  ...words
}: WordsProps & Readonly<{ onClick: () => void }>) {
  return (
    <RowButton variant="ghost" className={INNER} onClick={onClick}>
      <GoalActionWords {...words} />
    </RowButton>
  )
}

/** The rows, one under another with a rule between them. */
export function GoalActionRows({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="flex flex-col divide-y">{children}</div>
}
