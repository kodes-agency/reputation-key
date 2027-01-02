import { useState } from 'react'
import { Building2, ChartColumn, QrCode } from 'lucide-react'
import { StaffSurface } from './staff-surface'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '#/components/ui/tabs'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
} from '#/components/ui/select'
import { StaffAccountMenu } from './staff-account-menu'
import { StaffCode } from './staff-code'
import { StaffResults } from './staff-results'
import type {
  StaffHomeData,
  StaffHomeFns,
  StaffHomeSearch,
  StaffParticipation,
} from './types'

export function StaffHomeView({
  home,
  participation,
  search,
  onSearch,
  fns,
  embedded,
  switching,
}: Readonly<{
  home: StaffHomeData
  participation: StaffParticipation
  search: StaffHomeSearch
  onSearch: (search: StaffHomeSearch) => void
  fns: StaffHomeFns
  embedded: boolean
  switching: boolean
}>) {
  const [accountOpen, setAccountOpen] = useState(false)
  const properties = (
    <section aria-label="Property" className="staff-home__property">
      <Building2 size={16} aria-hidden />
      {home.participations.length > 1 ? (
        <Select
          disabled={switching}
          value={participation.participationId}
          onValueChange={(p) => onSearch({ ...search, p })}
        >
          <SelectTrigger aria-label="Property" variant="property">
            <SelectValue>{participation.propertyName}</SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectGroup>
              <SelectLabel>Your properties</SelectLabel>
              {home.participations.map((row) => (
                <SelectItem key={row.participationId} value={row.participationId}>
                  {row.propertyName}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      ) : (
        <span className="truncate">{participation.propertyName}</span>
      )}
    </section>
  )
  const loading = (
    <p role="status" className="staff-message">
      Switching property…
    </p>
  )
  return (
    <StaffSurface participation={participation} tab={search.tab} embedded={embedded}>
      <Tabs
        value={search.tab}
        onValueChange={(tab) => {
          if (tab === 'code' || tab === 'results') onSearch({ ...search, tab })
        }}
        className="staff-home__tabs"
      >
        <div className="staff-home__panels">
          <TabsContent value="code">
            <h1 className="sr-only">My code</h1>
            <div className="staff-code__frame">
              <header className="staff-code__head">
                {properties}
                <StaffAccountMenu
                  fns={fns}
                  propertyName={participation.propertyName}
                  onPanelChange={setAccountOpen}
                />
              </header>
              {switching ? (
                loading
              ) : accountOpen ? null : (
                <StaffCode
                  key={participation.participationId}
                  participationId={participation.participationId}
                  look={participation.look}
                  name={participation.propertyName}
                  read={fns.getMyCode}
                  codeVersion={
                    participation.portalState === 'paused'
                      ? null
                      : participation.codeVersion
                  }
                />
              )}
            </div>
          </TabsContent>
          <TabsContent value="results" data-results>
            <div className="staff-results">
              <header className="staff-results__head">
                <h1 className="staff-results__title">My results</h1>
                <StaffAccountMenu fns={fns} propertyName={participation.propertyName} />
              </header>
              {properties}
              {switching ? (
                loading
              ) : (
                <StaffResults
                  participation={participation}
                  period={search.period}
                  onPeriod={(period) => onSearch({ ...search, period })}
                  compare={search.compare}
                  onCompare={(compare) => onSearch({ ...search, compare })}
                  fns={fns}
                />
              )}
            </div>
          </TabsContent>
        </div>
        <TabsList variant="bottom" aria-label="Your code and results">
          <TabsTrigger value="code">
            <QrCode aria-hidden="true" />
            Code
          </TabsTrigger>
          <TabsTrigger value="results">
            <ChartColumn aria-hidden="true" />
            My results
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </StaffSurface>
  )
}
