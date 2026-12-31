// Dashboard → Google (redesign rows 1, 7b).
//
// One heading and the report. The period and the comparison it is read against
// are the page's own (`?period=`, `?compare=`), not the Dashboard's range: the
// section holds the control, because what it names is the report on screen.
import { Link } from '@tanstack/react-router'
import { Alert, AlertDescription } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { DescriptionList, DescriptionItem } from '#/components/ui/description-list'
import { SectionTitle } from '#/components/ui/section-title'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '#/components/ui/tabs'
import { PageShell } from '#/components/layout/page-shell'
import { PageHeader } from '#/components/layout/page-header'
import { NAV_LABEL } from '#/components/layout/nav-labels'
import { trailCrumbs } from '#/components/layout/page-identity'
import type {
  GooglePerformanceCompareChoice,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import type { PropertyLifecycleState } from '#/contexts/property/public-api'
import type { GooglePerformanceSelection } from './google-performance-period-words'
import { GooglePerformanceSection } from './google-performance-section'
import type { GooglePerformanceServerFns } from './use-google-performance'
import type { GoogleSearchWordsServerFns } from './use-google-search-words'

export interface PropertyGooglePageProps {
  property: Readonly<{
    id: string
    name: string
    timezone: string
    lifecycleState: PropertyLifecycleState
    /** As imported from Google: its end names the town, region and postal code. */
    address?: string | null
    /** The broad kind of business, which picks the search words' word lists. */
    businessFamily?: BusinessFamily | null
  }>
  propertyId: string
  period: GooglePerformancePeriod
  compare: GooglePerformanceCompareChoice
  onSelectionChange: (selection: GooglePerformanceSelection) => void
  performanceFns: GooglePerformanceServerFns
  searchWordsFns?: GoogleSearchWordsServerFns
}

export function PropertyGooglePage({
  property,
  propertyId,
  period,
  compare,
  onSelectionChange,
  performanceFns,
  searchWordsFns,
}: PropertyGooglePageProps) {
  return (
    <PageShell tier="dashboard">
      <PageHeader
        title="Google profile"
        actions={
          <Button variant="outline" asChild>
            <Link to="/properties/$propertyId/settings/google" params={{ propertyId }}>
              Connection settings
            </Link>
          </Button>
        }
        description="How people find you on Search and Maps, and what they do next."
        breadcrumbs={trailCrumbs(
          'property',
          { propertyId, propertyName: property.name },
          NAV_LABEL.google,
        )}
      />

      <Tabs defaultValue="performance">
        <TabsList aria-label="Google profile" variant="line">
          <TabsTrigger value="performance">Performance</TabsTrigger>
          <TabsTrigger value="details">Profile details</TabsTrigger>
        </TabsList>
        <TabsContent value="performance">
          {/* No remount on a new period: the report on screen stays, dimmed, while
          the next one loads, and the section clears it at its own deadline. */}
          {property.lifecycleState === 'suspended' ? (
            <Alert variant="info">
              <AlertDescription>
                Google performance is paused while this property is suspended.
              </AlertDescription>
            </Alert>
          ) : (
            <GooglePerformanceSection
              key={propertyId}
              propertyId={propertyId}
              propertyName={property.name}
              address={property.address ?? null}
              businessFamily={property.businessFamily ?? null}
              timezone={property.timezone}
              period={period}
              compare={compare}
              serverFns={performanceFns}
              {...(searchWordsFns ? { searchWordsFns } : {})}
              onSelectionChange={onSelectionChange}
            />
          )}
        </TabsContent>
        <TabsContent value="details">
          <div className="grid gap-8 pt-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <section aria-labelledby="listing-details" className="space-y-5">
              <SectionTitle id="listing-details">Profile details</SectionTitle>
              <DescriptionList>
                <DescriptionItem term="Property">{property.name}</DescriptionItem>
                <DescriptionItem term="Address">
                  {property.address || 'No address on file'}
                </DescriptionItem>
                <DescriptionItem term="Time zone">{property.timezone}</DescriptionItem>
              </DescriptionList>
              <p className="text-sm text-muted-foreground">
                Edit your public listing on Google. Only the details stored for this
                property are shown here.
              </p>
              <Button asChild variant="outline">
                <a
                  href="https://business.google.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open Google Business Profile
                </a>
              </Button>
            </section>
            <section
              aria-labelledby="listing-checks"
              className="space-y-4 lg:border-l lg:pl-6"
            >
              <SectionTitle id="listing-checks">Worth checking</SectionTitle>
              <p className="text-sm text-muted-foreground">
                Open the listing on a phone, like a customer.
              </p>
              <DescriptionList stacked>
                <DescriptionItem term="Phone and hours">
                  Call the listed number and check holiday hours.
                </DescriptionItem>
                <DescriptionItem term="Directions and parking">
                  Check that directions lead to the right entrance.
                </DescriptionItem>
                <DescriptionItem term="Website link">
                  Test the link to your website or booking page.
                </DescriptionItem>
              </DescriptionList>
            </section>
          </div>
        </TabsContent>
      </Tabs>
    </PageShell>
  )
}
