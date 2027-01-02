import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#/components/ui/tabs'
import { createKeys } from '#/shared/queries/query-keys'
import type { ListMyBetaFeedback, SubmitBetaFeedback } from './beta-feedback-form-context'
import { BetaFeedbackForm } from './beta-feedback-form'
import { BetaFeedbackReceipt } from './beta-feedback-receipt'
import { BetaFeedbackReports } from './beta-feedback-reports'

type Panel = 'report' | 'reports'

type Props = Readonly<{
  submitFeedback: SubmitBetaFeedback
  listFeedback?: ListMyBetaFeedback
  onReportsSeen?: () => void
  /** Which panel opens first; a report-outcome notification asks for reports. */
  initialPanel?: Panel
  staff?: boolean
}>

function PrivacyNotice({ staff }: Readonly<{ staff: boolean }>) {
  return (
    <div className="flex gap-3 rounded-lg border bg-muted/35 p-3 text-sm">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="space-y-1 text-muted-foreground">
        <p>
          {staff
            ? 'We send what you write, any screenshot you add, a few details about the problem, and a report reference that contains no personal details.'
            : 'Only the text you enter, a screenshot if you add one, controlled diagnostic categories, and an opaque receipt are sent.'}
        </p>
        <p>
          Please don&apos;t type customer names, review text, contact details, passwords,
          or access codes. RepKey never records your screen on its own.
        </p>
      </div>
    </div>
  )
}

/**
 * Everything behind the launcher, in its own module so the app shell does not
 * carry the form, the reports panel or their dependencies in the initial
 * closure. Nobody loads this until they open the dialog.
 */
function BetaFeedbackDialogBody({
  submitFeedback,
  listFeedback,
  onReportsSeen,
  initialPanel = 'report',
  staff = false,
}: Props) {
  const { identityKeys } = createKeys(useTenantScope())
  const [reference, setReference] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>(initialPanel)
  // Keep the draft in this dialog while a reporter checks history. Opening
  // a history notification alone should not start a report or capture a layout.
  const [started, setStarted] = useState(initialPanel === 'report')
  const queryClient = useQueryClient()

  const onSubmitted = (submittedReference: string): void => {
    setReference(submittedReference)
    // The new report belongs in the history the next tab opens on.
    void queryClient.invalidateQueries({ queryKey: identityKeys.myBetaFeedback() })
  }

  const reportPanel = reference ? (
    <BetaFeedbackReceipt
      reference={reference}
      onTrackReports={
        listFeedback
          ? () => {
              setStarted(false)
              setReference(null)
              setPanel('reports')
            }
          : undefined
      }
      onReportAnother={() => setReference(null)}
    />
  ) : (
    <>
      <PrivacyNotice staff={staff} />
      <BetaFeedbackForm submitFeedback={submitFeedback} onSubmitted={onSubmitted} />
    </>
  )

  // Without a list seam there is no second panel to switch to.
  if (!listFeedback) return reportPanel

  return (
    <Tabs
      value={panel}
      onValueChange={(value) => {
        if (value === 'report') setStarted(true)
        if (value === 'reports' || value === 'report') setPanel(value)
      }}
    >
      <TabsList className="w-full">
        <TabsTrigger value="report" className="flex-1">
          Report
        </TabsTrigger>
        <TabsTrigger value="reports" className="flex-1">
          Your reports
        </TabsTrigger>
      </TabsList>
      <TabsContent
        value="report"
        forceMount={started || undefined}
        hidden={panel !== 'report'}
        className="mt-4 space-y-5"
      >
        {reportPanel}
      </TabsContent>
      <TabsContent value="reports" className="mt-4">
        <BetaFeedbackReports
          listFeedback={listFeedback}
          enabled={panel === 'reports'}
          onSeen={onReportsSeen}
        />
      </TabsContent>
    </Tabs>
  )
}

// Default export because React.lazy requires one; this module has no other
// caller, so a named export beside it would only be dead surface.
export default BetaFeedbackDialogBody
