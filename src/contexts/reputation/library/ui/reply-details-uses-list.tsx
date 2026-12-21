// Where one detail is chosen. A one-line count comes first, then on request each setting that
// chooses it and the exact reply situations that inherit from that setting.
import { ChevronDown } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import type { DetailUses } from './reply-details-uses'
import { count, scopeLabel } from './reply-details-words'

export function usesSummary(uses: DetailUses): string {
  if (uses.direct.length === 0) return 'Not chosen for any reply yet.'
  if (uses.situations === 0)
    return `Chosen in ${count(uses.direct.length, 'setting', 'settings')}, but narrower settings replace it everywhere.`
  const shared = uses.situations > 1 ? 'Shared by' : 'Used in'
  return `${shared} ${count(uses.situations, 'reply situation', 'reply situations')}, from ${count(uses.direct.length, 'setting', 'settings')}.`
}

type Props = Readonly<{ id: string; uses: DetailUses }>

export function ReplyDetailsUsesList({ id, uses }: Props) {
  if (uses.direct.length === 0)
    return <p className="text-sm text-muted-foreground">{usesSummary(uses)}</p>
  return (
    <Collapsible className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-sm text-muted-foreground">{usesSummary(uses)}</p>
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-controls={`${id}-uses`}
            className="group"
          >
            Show where
            <ChevronDown
              aria-hidden
              className="transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            />
          </Button>
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent id={`${id}-uses`}>
        <ul className="flex flex-col gap-3 border-l pl-4 text-sm">
          {uses.groups.map((group) => (
            <li key={scopeLabel(group.source)} className="flex flex-col gap-1">
              <span className="font-medium">Chosen for {scopeLabel(group.source)}</span>
              {group.situations.length === 0 ? (
                <span className="text-muted-foreground">
                  Narrower settings replace it in every situation.
                </span>
              ) : (
                <ul
                  aria-label={`Reply situations using the choice for ${scopeLabel(group.source)}`}
                  className="flex flex-col gap-0.5 text-muted-foreground"
                >
                  {group.situations.map((situation) => (
                    <li key={scopeLabel(situation)}>{scopeLabel(situation)}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}
