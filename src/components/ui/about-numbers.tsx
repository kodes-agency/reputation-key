// "About these numbers": a closed-until-asked list of how a check-in page
// counts, each line a term and what it means.
import { ChevronDown } from 'lucide-react'

export type AboutLine = Readonly<{ term: string; text: string }>

export function AboutNumbers({ lines }: Readonly<{ lines: readonly AboutLine[] }>) {
  return (
    <details className="group rounded-lg border px-4">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium">
        About these numbers
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <ul className="flex flex-col gap-2 pb-4 text-xs leading-relaxed text-muted-foreground">
        {lines.map((line) => (
          <li key={line.term}>
            <b className="font-medium text-foreground">{line.term}</b> {line.text}
          </li>
        ))}
      </ul>
    </details>
  )
}
