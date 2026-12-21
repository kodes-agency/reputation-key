import type { ReplyScenario } from '#/shared/reply/reply-scenario-cases'
import type { ScenarioState } from '#/shared/reply-library/scenario-settings'
import type { ScenarioDraft } from './reply-scenario-model'
import type { SituationMarks } from './reply-scenario-selector'

/** Which situations have saved settings of their own, and which have unsaved work. */
export function situationMarks(
  state: ScenarioState,
  draft: ScenarioDraft,
): SituationMarks {
  return {
    customised: new Set<ReplyScenario>(state.rows.map((row) => row.scenario)),
    changed: new Set<ReplyScenario>(draft.scopes.map((item) => item.scope.scenario)),
  }
}
