import { useNavigate } from '@tanstack/react-router'
import { Building2, ChevronRight } from 'lucide-react'
import { DialogContent, DialogTitle } from '#/components/ui/dialog'
import {
  Command,
  CommandInput,
  CommandGroup,
  CommandList,
  CommandItem,
  CommandEmpty,
} from '#/components/ui/command'
import { useSidebar } from '#/components/ui/sidebar'
import { matchesSearchText, sortPropertiesByName } from '#/components/ui/property-search'
import { MAX_LIST_SEARCH_LENGTH } from '#/components/ui/list-search-limit'
import type { NavLinkTarget } from './nav-items-shared'
import type { SearchProps } from './workspace-search'
import { useWorkspaceAccounts } from './settings-sidebar'

// Values identify rows, never match text. Two accessible properties can have
// the same name, and a fragment of an internal ID is not a search result.
export default function WorkspaceSearchResults({
  properties,
  destinations,
  close,
}: SearchProps & { close: () => void }) {
  const navigate = useNavigate()
  const accountPages = useWorkspaceAccounts(properties.length).map(
    ({ key, label, icon, to }) => ({ key, label, icon, link: { to } }),
  )
  const pages = [
    ...destinations,
    ...accountPages,
    { key: 'all', label: 'All properties', icon: Building2, link: { to: '/properties' } },
  ]
  const { setOpenMobile } = useSidebar()
  function go(link: NavLinkTarget) {
    close()
    setOpenMobile(false)
    void navigate(link)
  }
  return (
    <DialogContent size="finder" aria-describedby={undefined}>
      <DialogTitle className="sr-only">Find a page or property</DialogTitle>
      <Command
        label="Find a page or property"
        filter={(_, query, keywords) =>
          keywords?.some((s) => matchesSearchText(s, query)) ? 1 : 0
        }
      >
        <CommandInput
          finder
          placeholder="Find a page or property"
          maxLength={MAX_LIST_SEARCH_LENGTH}
        />
        <CommandList finder>
          <CommandEmpty>No matching pages or properties</CommandEmpty>
          <CommandGroup heading="Pages">
            {pages.map(
              ({ key, label, link, icon: Icon }) =>
                link && (
                  <CommandItem
                    finder
                    key={key}
                    value={key}
                    keywords={[label]}
                    onSelect={() => go(link)}
                  >
                    <Icon />
                    <span className="flex-1">{label}</span>
                    <ChevronRight />
                  </CommandItem>
                ),
            )}
          </CommandGroup>
          <CommandGroup heading="Properties">
            {sortPropertiesByName(properties).map(({ id, name, address }) => (
              <CommandItem
                finder
                key={id}
                value={id}
                keywords={address ? [name, address] : [name]}
                onSelect={() =>
                  go({ to: '/properties/$propertyId', params: { propertyId: id } })
                }
              >
                <Building2 />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate font-semibold">{name}</span>
                  {address && (
                    <span className="truncate text-xs text-muted-foreground">
                      {address}
                    </span>
                  )}
                </span>
                <ChevronRight />
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
        <p className="hidden border-t px-5 py-3 text-xs text-muted-foreground md:block">
          ↑ ↓ to move · Enter to open · Esc to close
        </p>
      </Command>
    </DialogContent>
  )
}
