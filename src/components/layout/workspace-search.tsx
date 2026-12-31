import { useState } from 'react'
import { Search } from 'lucide-react'
import { Dialog, DialogTrigger } from '#/components/ui/dialog'
import { IconButton } from '#/components/ui/icon-button'
import type { ManagerDestination } from './manager-nav-items'

type Finder = typeof import('./workspace-search-results').default
export type SearchProps = Readonly<{
  properties: readonly Readonly<{ id: string; name: string; address?: string | null }>[]
  destinations: readonly ManagerDestination[]
}>

// Load the command palette on demand. A cancelled request must never reopen
// the dialog after the user has left the page.
export function WorkspaceSearch(props: SearchProps) {
  const [Results, setResults] = useState<Finder | null>(null)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  function change(next: boolean) {
    setOpen(next)
    if (!next || Results) return
    setFailed(false)
    void import('./workspace-search-results').then(
      (module) => setResults(() => module.default),
      () => {
        setOpen(false)
        setFailed(true)
      },
    )
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>
        <IconButton
          label="Find a page or property"
          size="icon-sm"
          aria-busy={open && !Results}
        >
          <Search />
        </IconButton>
      </DialogTrigger>
      {failed && (
        <span role="alert" className="text-xs text-negative">
          Search unavailable. Try again.
        </span>
      )}
      {open && Results && <Results {...props} close={() => change(false)} />}
    </Dialog>
  )
}
