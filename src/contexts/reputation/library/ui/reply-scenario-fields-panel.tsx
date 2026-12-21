import { useId, useState } from 'react'
import { Button } from '#/components/ui/button'
import { SectionTitle } from '#/components/ui/section-title'
import type {
  ScenarioScope,
  ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import type { ResolvedScenarioVoice } from '#/shared/reply-library/scenario-voice'
import { ScenarioFieldRow, type FieldActions } from './reply-scenario-controls'
import type { FieldSection, FieldView } from './reply-scenario-fields'

const SECTION_TITLE: Readonly<Record<FieldSection, string>> = {
  writing: 'How the reply is written',
  name: 'Greeting, name and emoji',
  parts: 'Contact, closing and signature',
}

function Section({
  section,
  views,
  ...row
}: Readonly<{
  section: FieldSection
  views: readonly FieldView[]
  scope: ScenarioScope
  voice: ResolvedScenarioVoice
  prospective: ScenarioState
  disabled: boolean
  actions: FieldActions
}>) {
  const id = useId()
  const own = views.filter((view) => view.section === section)
  if (own.length === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4">
      <SectionTitle level={3} id={id}>
        {SECTION_TITLE[section]}
      </SectionTitle>
      <div className="grid gap-5 lg:grid-cols-2">
        {own.map((view) => (
          <ScenarioFieldRow key={view.field} view={view} {...row} />
        ))}
      </div>
    </section>
  )
}

/**
 * The selected situation's settings. Writing choices show first. The outer parts open
 * on request, or at once when one of them already differs or has unsaved work.
 */
export function ScenarioFieldsPanel(
  props: Readonly<{
    views: readonly FieldView[]
    scope: ScenarioScope
    voice: ResolvedScenarioVoice
    prospective: ScenarioState
    disabled: boolean
    actions: FieldActions
  }>,
) {
  const [open, setOpen] = useState(false)
  const busy = props.views.some(
    (view) => view.section !== 'writing' && (view.direct || view.pending !== null),
  )
  const expanded = open || busy
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Section section="writing" {...props} />
      {expanded ? (
        <>
          <Section section="name" {...props} />
          <Section section="parts" {...props} />
        </>
      ) : null}
      {busy ? null : (
        <Button
          wrap
          type="button"
          variant="outline"
          aria-expanded={expanded}
          className="self-start"
          onClick={() => setOpen((value) => !value)}
        >
          {expanded ? 'Fewer choices' : 'Greeting, contact and signature'}
        </Button>
      )}
    </div>
  )
}
