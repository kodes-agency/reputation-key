// BQC-5.1: Cross-context public-api architecture test.
//
// src/contexts/CONTEXT.md "Dependency rules":
//   "Cross-context: import from the area's public-api.ts only. Never from
//    domain/, infrastructure/, server/, or non-public-api application/."
//   "Exception: Cross-context adapter implementations ... may import the port
//    they implement. The port IS the public interface for adapter contracts."
//
// Drives the real oxlint.config.ts through Oxlint (scripts/oxlint-fixtures.mjs),
// so the test covers both the local rule (`local/cross-context-public-api`)
// and its registration for src/contexts/**. Every snippet goes to Oxlint in one
// run (the first `beforeAll`): `lintSnippet` queues one while the file is
// collected, at a numbered sibling of the path when an earlier snippet holds it
// (the folder and the adapter or contracts suffix decide the verdict, not the
// rest of the name), and returns a reader of its diagnostics. The reader throws
// before the run, and the helper throws when a snippet was not linted, so "the
// rule did not fire" never means "nothing ran".

import { beforeAll, describe, it, expect } from 'vitest'
import {
  createFixtureBatch,
  LINT_BATCH_TIMEOUT_MS,
} from '../../../scripts/oxlint-fixtures.mjs'

const RULE_ID = 'local/cross-context-public-api'

const batch = createFixtureBatch()
const lintSnippet = (code: string, importerRelPath: string) => {
  const place = batch.queueFresh(importerRelPath, code)
  return () => batch.diagnostics(place)
}

beforeAll(() => {
  batch.lint()
}, LINT_BATCH_TIMEOUT_MS)

const hitsRule = (messages: Array<{ ruleId: string | null }>): boolean =>
  messages.some((m) => m.ruleId === RULE_ID)

describe('BQC-5.1: cross-context public-api rule', () => {
  const flagsApplicationForeignDomain = lintSnippet(
    `import { assertRegionResolved } from '#/contexts/property/domain/processing-routing'\nexport const gate = assertRegionResolved\n`,
    'src/contexts/ai/application/use-cases/sample.ts',
  )
  it('flags application → foreign domain', () => {
    const messages = flagsApplicationForeignDomain()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const flagsApplicationForeignNonPublic = lintSnippet(
    `import type { OrganizationExportContributor } from '#/contexts/identity/application/ports/organization-export-contributor.port'\nexport type { OrganizationExportContributor }\n`,
    'src/contexts/integration/application/use-cases/sample.ts',
  )
  it('flags application → foreign non-public-api application', () => {
    // @proof ARCHITECTURE_BOUNDARY_IMPORTS#2
    const messages = flagsApplicationForeignNonPublic()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const allowsApplicationForeignPublicApi = lintSnippet(
    `import type { StaffPublicApi } from '#/contexts/identity/public-api'\nexport type { StaffPublicApi }\n`,
    'src/contexts/portal/application/use-cases/sample.ts',
  )
  it('allows application → foreign public-api', () => {
    const messages = allowsApplicationForeignPublicApi()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(false)
  })

  // The public API sits at the area's root. Path math only: the target need
  // not exist.
  const flagsTheRetiredApplicationPublic = lintSnippet(
    `import type { PropertyPublicApi } from '#/contexts/property/application/public-api'\nexport type { PropertyPublicApi }\n`,
    'src/contexts/portal/editor/sample.server.ts',
  )
  it('flags the retired application/public-api of an area that moved', () => {
    const messages = flagsTheRetiredApplicationPublic()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const allowsARelativeImportOf = lintSnippet(
    `import type { PropertyPublicApi } from '../../property/public-api'\nexport type { PropertyPublicApi }\n`,
    'src/contexts/portal/editor/sample.server.ts',
  )
  it('allows a relative import of a foreign root public-api', () => {
    const messages = allowsARelativeImportOf()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(false)
  })

  it.each(
    [
      '#/contexts/property/lifecycle/public-api',
      '#/contexts/property/domain/public-api',
      '#/contexts/identity/staff/people-public-api.server',
      '#/contexts/portal/groups/portal-group-public-api.server',
    ].map(
      (source) =>
        [
          source,
          lintSnippet(
            `import '${source}'\n`,
            'src/contexts/integration/imports/sample.server.ts',
          ),
        ] as const,
    ),
  )('flags %s, which is not the area public API', async (_source, linted) => {
    const messages = linted()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const allowsInfrastructureAdaptersForeignApplication = lintSnippet(
    `import type { OrganizationExportContributor } from '#/contexts/identity/application/ports/organization-export-contributor.port'\nexport type { OrganizationExportContributor }\n`,
    'src/contexts/integration/infrastructure/adapters/sample.adapter.ts',
  )
  it('allows infrastructure/adapters → foreign application/ports (adapter exception)', () => {
    const messages = allowsInfrastructureAdaptersForeignApplication()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(false)
  })

  const flagsInfrastructureOutsideAdaptersForeign = lintSnippet(
    `import type { OrganizationExportContributor } from '#/contexts/identity/application/ports/organization-export-contributor.port'\nexport type { OrganizationExportContributor }\n`,
    'src/contexts/integration/infrastructure/repositories/sample.ts',
  )
  it('flags infrastructure outside adapters/ → foreign application/ports', () => {
    const messages = flagsInfrastructureOutsideAdaptersForeign()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const allowsAFeatureAdapterForeign = lintSnippet(
    `import type { OrganizationExportContributor } from '#/contexts/identity/application/ports/organization-export-contributor.port'\nexport type { OrganizationExportContributor }\n`,
    'src/contexts/integration/imports/sample.adapter.server.ts',
  )
  it('allows a feature adapter → foreign application/ports (adapter exception)', () => {
    const messages = allowsAFeatureAdapterForeign()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(false)
  })

  const flagsAFeatureServerFile = lintSnippet(
    `import type { OrganizationExportContributor } from '#/contexts/identity/application/ports/organization-export-contributor.port'\nexport type { OrganizationExportContributor }\n`,
    'src/contexts/integration/imports/sample.server.ts',
  )
  it('flags a feature server file that is not an adapter → foreign application/ports', () => {
    const messages = flagsAFeatureServerFile()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const flagsAFeatureAdapterForeign = lintSnippet(
    `import '#/contexts/identity/infrastructure/sample'\n`,
    'src/contexts/integration/imports/sample.adapter.server.ts',
  )
  it('flags a feature adapter → foreign infrastructure', () => {
    const messages = flagsAFeatureAdapterForeign()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const flagsInfrastructureForeignInfrastructure = lintSnippet(
    `import { BetaFeedbackTriageRepository } from '#/contexts/identity/infrastructure/beta-feedback-triage.repository'\nexport const factory = BetaFeedbackTriageRepository\n`,
    'src/contexts/property/infrastructure/sample.ts',
  )
  it('flags infrastructure → foreign infrastructure', () => {
    const messages = flagsInfrastructureForeignInfrastructure()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const allowsContextBuildTsForeign = lintSnippet(
    `import type { PropertyPublicApi } from '#/contexts/property/public-api'\nexport type { PropertyPublicApi }\n`,
    'src/contexts/integration/build.ts',
  )
  it('allows context build.ts → foreign public-api', () => {
    const messages = allowsContextBuildTsForeign()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(false)
  })

  const flagsContextBuildTsForeign = lintSnippet(
    `import { BetaFeedbackTriageRepository } from '#/contexts/identity/infrastructure/beta-feedback-triage.repository'\nexport const factory = BetaFeedbackTriageRepository\n`,
    // Another context's build.ts: one run lints a path once, and the rule reads the folder.
    'src/contexts/property/build.ts',
  )
  it('flags context build.ts → foreign infrastructure', () => {
    // @proof ARCHITECTURE_BOUNDARY_IMPORTS#1
    const messages = flagsContextBuildTsForeign()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const flagsRelativeImportsCrossingInto = lintSnippet(
    `import { assertRegionResolved } from '../../property/domain/processing-routing'\nexport const gate = assertRegionResolved\n`,
    'src/contexts/ai/application/sample.ts',
  )
  it('flags relative imports crossing into a foreign context domain', () => {
    const messages = flagsRelativeImportsCrossingInto()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const allowsSameContextImports = lintSnippet(
    `import { aiError } from '../../domain/errors'\nimport type { AiControl } from '../ports/ai-control.port'\nexport const make = (_control: AiControl) => aiError\n`,
    'src/contexts/ai/application/use-cases/sample.ts',
  )
  it('allows same-context imports', () => {
    const messages = allowsSameContextImports()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(false)
  })

  const flagsReExportsFromA = lintSnippet(
    `export { isPortalError } from '#/contexts/portal/domain/errors'\n`,
    'src/contexts/guest/application/sample.ts',
  )
  it('flags re-exports from a foreign context domain', () => {
    const messages = flagsReExportsFromA()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const flagsDynamicImportsOfForeign = lintSnippet(
    `export async function load() {\n  return import('#/contexts/identity/infrastructure/beta-feedback-triage.repository')\n}\n`,
    'src/contexts/property/application/sample.ts',
  )
  it('flags dynamic imports of foreign context infrastructure', () => {
    // @proof ARCHITECTURE_BOUNDARY_IMPORTS#3
    const messages = flagsDynamicImportsOfForeign()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const flagsInlineImportTypesOf = lintSnippet(
    `export type Gate = import('#/contexts/property/domain/processing-routing').ProcessingRouting\n`,
    'src/contexts/ai/application/use-cases/sample.ts',
  )
  it('flags inline import types of a foreign context domain', () => {
    const messages = flagsInlineImportTypesOf()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const flagsRelativeInlineImportTypes = lintSnippet(
    `export type Gate = import('../../property/domain/processing-routing').ProcessingRouting\n`,
    'src/contexts/ai/application/sample.ts',
  )
  it('flags relative inline import types crossing into a foreign context', () => {
    const messages = flagsRelativeInlineImportTypes()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const flagsTypeofInlineImportsOf = lintSnippet(
    `export type Purge = typeof import('#/contexts/identity/infrastructure/beta-feedback-triage.repository')\n`,
    'src/contexts/property/application/sample.ts',
  )
  it('flags typeof inline imports of foreign context infrastructure', () => {
    const messages = flagsTypeofInlineImportsOf()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
  })

  const allowsInlineImportTypesOf = lintSnippet(
    `export type IsActive = import('#/contexts/property/public-api').PropertyLifecyclePublicApi['isPropertyActive']\n`,
    'src/contexts/portal/application/use-cases/sample.ts',
  )
  it('allows inline import types of a foreign public-api', () => {
    const messages = allowsInlineImportTypesOf()
    expect(hitsRule(messages), JSON.stringify(messages)).toBe(false)
  })
  describe('browser surface', () => {
    const screen = 'src/contexts/property/setup/ui/sample.tsx'

    const allowsAUiScreenType = lintSnippet(
      `import type { listPortals } from '#/contexts/portal/server/portals'\nexport type Shape = typeof listPortals\n`,
      screen,
    )
    it('allows a ui screen → type-only foreign server imports', () => {
      const messages = allowsAUiScreenType()
      expect(hitsRule(messages), JSON.stringify(messages)).toBe(false)
    })

    const allowsANamedContractFile = lintSnippet(
      `import type { listPortals } from '#/contexts/portal/server/portals'\nexport type Shape = typeof listPortals\n`,
      'src/contexts/property/setup/setup-plan.contracts.ts',
    )
    it('allows a named contract file → type-only foreign server imports', () => {
      const messages = allowsANamedContractFile()
      expect(hitsRule(messages), JSON.stringify(messages)).toBe(false)
    })

    const flagsAUiScreenTaking = lintSnippet(
      `import { listPortals } from '#/contexts/portal/server/portals'\nexport const read = listPortals\n`,
      screen,
    )
    it('flags a ui screen taking a foreign server value', () => {
      const messages = flagsAUiScreenTaking()
      expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
    })

    const flagsAUiScreenForeign = lintSnippet(
      `import type { Wizard } from '#/contexts/reporting/rating-goals/ui/rating-goal-wizard'\nimport type { Notice } from '#/contexts/identity/consent/merchant-ai-notice.contracts'\nexport type Shapes = [Wizard, Notice]\n`,
      screen,
    )
    it('flags a ui screen → foreign ui, dto and application even for types', () => {
      const messages = flagsAUiScreenForeign()
      expect(
        messages.filter((m) => m.ruleId === 'local/cross-context-public-api'),
      ).toHaveLength(2)
    })

    const flagsANonUiFile = lintSnippet(
      `import type { listPortals } from '#/contexts/portal/server/portals'\nexport type Shape = typeof listPortals\n`,
      'src/contexts/property/application/use-cases/sample.ts',
    )
    it('flags a non-ui file → foreign server types', () => {
      const messages = flagsANonUiFile()
      expect(hitsRule(messages), JSON.stringify(messages)).toBe(true)
    })
  })
})
