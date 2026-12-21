/**
 * Persisted-model lifecycle authority (FND-02).
 *
 * A hidden route or denied capability says nothing about the rows already in
 * PostgreSQL. This catalogue therefore classifies every Drizzle `pgTable`
 * export independently of UI/runtime reachability. The companion guard scans
 * the schema directory in both directions, so a new or removed table must make
 * an explicit lifecycle decision here.
 */

import type { DataFateGroup, DataFateRow } from './data-fate-types'
export type { DataFateDisposition, DataFateOwner, DataFateRow } from './data-fate-types'

export function dataFateKey(schemaFile: string, exportName: string): string {
  return `${schemaFile}#${exportName}`
}

function rows(group: DataFateGroup): readonly DataFateRow[] {
  return group.exportNames.map((exportName) =>
    Object.freeze({
      schemaFile: group.schemaFile,
      exportName,
      owner: group.owner,
      disposition: group.disposition,
      authority: group.authority,
      exitCriteria: group.exitCriteria ?? '',
    }),
  )
}

const ERASE_WITH_OWNER =
  'The owning lifecycle command must hide, erase, or expire the content with content-free completion evidence and restore-boundary verification.'

const RETAINED_HISTORY =
  'Retain as immutable history while its owning aggregate is active or archived; include it in scoped export, restore, retention, and erasure evidence.'

/**
 * Grouping keeps the authority reviewable without weakening exhaustiveness:
 * every table export is still named exactly once, and the filesystem guard
 * rejects inherited defaults or wildcard classifications.
 */
export const DATA_FATE_AUTHORITY = Object.freeze([
  ...rows({
    schemaFile: 'work-items.schema.ts',
    exportNames: ['workItems'],
    owner: 'platform',
    disposition: 'active_authority',
    authority: 'Durable work delivery',
    exitCriteria:
      'Retain unfinished work and settled idempotency receipts until an owning command explicitly retires them; Redis retention is never authority for deletion. Organization closure deletes the settled items once no work is unfinished and every outbox event is settled.',
  }),
  ...rows({
    schemaFile: 'activity.schema.ts',
    exportNames: ['recentActivityEntries'],
    owner: 'feed',
    disposition: 'recoverable_archive',
    authority: 'ACT-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'beta-feedback-masked-layout.schema.ts',
    exportNames: ['betaFeedbackMaskedLayouts'],
    owner: 'identity',
    disposition: 'erasable_source_content',
    authority: 'OBS-01/BETA.md §3',
    exitCriteria:
      'Optional Bug layout geometry consented to per submission. Its database CHECK fixes expiry to at most 30 days after capture and the retention sweep deletes on that column, so the horizon cannot be extended by reading, triaging or archiving the report it belongs to.',
  }),
  ...rows({
    schemaFile: 'beta-feedback-triage.schema.ts',
    exportNames: ['betaFeedbackTriage'],
    owner: 'identity',
    disposition: 'active_authority',
    authority: 'OBS-01',
  }),
  ...rows({
    schemaFile: 'beta-feedback-triage.schema.ts',
    exportNames: ['betaFeedbackTriageTransitions'],
    owner: 'identity',
    disposition: 'recoverable_archive',
    authority: 'OBS-01',
    exitCriteria:
      'Content-free triage transition evidence is retained through support response, incident/privacy handling, scoped export/restore, and the counsel-approved support retention horizon; no destructive lifecycle is active before approval.',
  }),
  ...rows({
    schemaFile: 'organization-lifecycle.schema.ts',
    exportNames: ['organizationLifecycleEvents'],
    owner: 'platform',
    disposition: 'recoverable_archive',
    authority: 'LIF-01',
    exitCriteria:
      'Content-free Organization lifecycle, command, Property erase, privacy-transition, and backup hold-release events are retained through retry/recovery and the applicable legal evidence horizon. No destructive event lifecycle is active.',
  }),
  ...rows({
    schemaFile: 'activity.schema.ts',
    exportNames: ['recentActivityActorLabelRedactions', 'recentActivityReplayFacts'],
    owner: 'feed',
    disposition: 'active_authority',
    authority: 'ACT-01/ARC-01',
  }),
  ...rows({
    schemaFile: 'activity.schema.ts',
    exportNames: ['operationalActionHistoryHeads', 'operationalActionHistoryLegalHolds'],
    owner: 'feed',
    disposition: 'active_authority',
    authority: 'ACT-01/ADR-0056',
  }),
  ...rows({
    schemaFile: 'activity.schema.ts',
    exportNames: ['operationalActionHistoryRecords'],
    owner: 'feed',
    disposition: 'recoverable_archive',
    authority: 'ACT-01/ADR-0056',
    exitCriteria:
      'Retain append-oriented action records and honor legal holds. The proposed 365-day horizon remains report-only until counsel approves a destructive lifecycle authority and restore/export evidence.',
  }),
  ...rows({
    schemaFile: 'ai-draft-measurements.schema.ts',
    exportNames: ['aiDraftMeasurements', 'aiDraftMeasurementLinks'],
    owner: 'ai',
    disposition: 'active_authority',
    authority: 'Phase 1 B3a / A-Q7',
  }),
  ...rows({
    schemaFile: 'ai.schema.ts',
    exportNames: [
      'aiExecutionControlHeads',
      'aiExecutionControlTransitions',
      'aiOperations',
      'aiOrganizationCostWindows',
      'aiPropertyProcessingProfiles',
    ],
    owner: 'ai',
    disposition: 'active_authority',
    authority: 'AI-01/AI-02/AI-04',
  }),
  ...rows({
    schemaFile: 'ai-review-analysis-enrollments.schema.ts',
    exportNames: ['aiReviewAnalysisEnrollments'],
    owner: 'ai',
    disposition: 'active_authority',
    authority: 'AI-01/AI-02/AI-04',
  }),
  ...rows({
    schemaFile: 'ai-review-analysis-backlog.schema.ts',
    exportNames: ['aiReviewAnalysisBacklog'],
    owner: 'ai',
    disposition: 'active_authority',
    authority: 'AI-01/AI-02/AI-04',
  }),
  ...rows({
    schemaFile: 'ai.schema.ts',
    exportNames: [
      'aiPropertyAggregateContributions',
      'aiPropertyAggregateHeads',
      'aiPropertyAggregateSettlements',
      'aiReviewAnalyses',
    ],
    owner: 'ai',
    disposition: 'erasable_source_content',
    authority: 'AI-01/AI-02/AI-04',
    exitCriteria: ERASE_WITH_OWNER,
  }),
  ...rows({
    schemaFile: 'ai-review-analysis-v3.schema.ts',
    exportNames: [
      'aiPropertyAggregateContributionMentions',
      'aiReviewAnalysisMentionSentences',
      'aiReviewAnalysisMentions',
    ],
    owner: 'ai',
    disposition: 'erasable_source_content',
    authority: 'AI-01/AI-02/AI-04',
    exitCriteria:
      'Review Analysis v3 derivatives: the owning lifecycle command hides and erases them, and the retention sweep deletes them 24 months after the analysis (the mention tables with the analysis or contribution they cascade from).',
  }),
  ...rows({
    schemaFile: 'ai-property-issue-groups.schema.ts',
    exportNames: ['aiPropertyIssueGroups', 'aiPropertyIssueMembers'],
    owner: 'ai',
    disposition: 'erasable_source_content',
    authority: 'AI-01/AI-02/AI-04',
    exitCriteria:
      'Property-local Review Analysis v3 issue identities, bounded member phrases and manager presentation metadata. Organization lifecycle erases them; the retention sweep removes expired unreferenced groups and their members after 24 months.',
  }),
  ...rows({
    schemaFile: 'ai-review-analysis-corrections.schema.ts',
    exportNames: ['aiReviewAnalysisMentionCorrections'],
    owner: 'ai',
    disposition: 'erasable_source_content',
    authority: 'AI-01/AI-02/AI-04',
    exitCriteria:
      'Manager corrections to Review Analysis v3 mentions: a kind and, for a changed cause, two short lowercase phrases the manager chose, never a quote or a name. They sit beside the kept answer, cascade with the analysis, and so are erased by Organization lifecycle and deleted by the retention sweep 24 months after the analysis.',
  }),
  ...rows({
    schemaFile: 'audit-events.schema.ts',
    exportNames: ['auditEvents'],
    owner: 'feed',
    disposition: 'active_authority',
    authority: 'Content-free audit history',
    exitCriteria:
      'Retain for 365 days from occurrence. Source tables and their safeguards remain until verified copying and coordinated writer/read cutover. Organization closure and Property erasure keep the event and replace every person identifier with a pseudonym.',
  }),
  ...rows({
    schemaFile: 'audit.ts',
    exportNames: ['auditLogs'],
    owner: 'feed',
    disposition: 'recoverable_archive',
    authority: 'ACT-01',
    exitCriteria: `${RETAINED_HISTORY} Organization closure, and Property erasure for the rows whose details name the Property, keep the event and replace every person identifier, IP address and free-text note with a pseudonym.`,
  }),
  ...rows({
    schemaFile: 'auth.ts',
    exportNames: [
      'account',
      'invitation',
      'member',
      'organization',
      'session',
      'user',
      'verification',
    ],
    owner: 'identity',
    disposition: 'active_authority',
    authority: 'SAFE-02/PPL-01',
    exitCriteria:
      "Organization closure deletes the Organization's memberships and invitations; the participant scope erases a person's login.",
  }),
  ...rows({
    schemaFile: 'dac.schema.ts',
    exportNames: ['permissionVersion'],
    owner: 'identity',
    disposition: 'active_authority',
    authority: 'SAFE-02/PPL-01',
  }),
  ...rows({
    schemaFile: 'goal.schema.ts',
    exportNames: [
      'goalMonthlyResults',
      'goalPrograms',
      'goalSubjectAssignments',
      'portalGoalPromptDeferrals',
      'propertyRatingGoalDeferrals',
      'propertyRatingGoals',
    ],
    owner: 'reporting',
    disposition: 'active_authority',
    authority: 'GOA-01',
  }),
  ...rows({
    schemaFile: 'goal.schema.ts',
    exportNames: [
      'goalMonthTargetChanges',
      'goalProgramVersions',
      'goalResultRevisions',
      'propertyRatingGoalChanges',
    ],
    owner: 'reporting',
    disposition: 'recoverable_archive',
    authority: 'GOA-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'google-connection.schema.ts',
    exportNames: ['googleConnections'],
    owner: 'integration',
    disposition: 'active_authority',
    authority: 'GGL-01/SAFE-04',
  }),
  ...rows({
    schemaFile: 'google-content-control.schema.ts',
    exportNames: ['capabilityExecutionControl'],
    owner: 'integration',
    disposition: 'active_authority',
    authority: 'SAFE-04/GGL-01',
  }),
  ...rows({
    schemaFile: 'google-content-control.schema.ts',
    exportNames: ['authorizationExecutionPermits'],
    owner: 'integration',
    disposition: 'active_authority',
    authority: 'SAFE-04/GGL-01',
    exitCriteria:
      "A Property's finished permits are deleted with the Property; Organization closure scrubs the initiator and correlation of the rest. The retention sweep (authorization_execution_permits.expired) deletes permits older than 30 days, except a reviews.reply permit whose reply publication attempt is still uncertain.",
  }),
  ...rows({
    schemaFile: 'google-import.schema.ts',
    exportNames: ['googleImports', 'googleImportItems'],
    owner: 'integration',
    disposition: 'active_authority',
    authority: 'Integration import checkpoints',
    exitCriteria:
      'Lifecycle cancellation, isolated restore and whole-import retention run on these tables; remove the import and all items 30 days after its first terminal completion without renewing that deadline on retry.',
  }),
  ...rows({
    schemaFile: 'google-import-discovery.schema.ts',
    exportNames: ['googleImportDiscoveryRecords'],
    owner: 'integration',
    disposition: 'erasable_source_content',
    authority: 'GGL-01/SAFE-04/LIF-01',
    exitCriteria:
      'Delete provider discovery content on redemption or authorization invalidation and no later than its database-enforced 24-hour expiry; retain content-free purge evidence.',
  }),
  ...rows({
    schemaFile: 'guest.schema.ts',
    // Every Portal visit writes a row here and the visit command reads it to
    // accept one visit per session, so its rows are current visit facts with a
    // lifecycle.
    exportNames: ['scanEvents'],
    owner: 'guest',
    disposition: 'active_authority',
    authority: 'GST-01/LIF-01/BETA.md §3',
    exitCriteria:
      'Each row is bounded by the retention sweep: scan_events.guest_session_pseudonym clears session_id after 24 hours, scan_events.abuse_pseudonym clears ip_hash after seven days, and scan_events.deidentified_fact deletes the row 24 UTC calendar months after the visit, the horizon the accepted Privacy Notice gives a Guest visit fact. An Organization purge deletes its rows sooner. The table itself stays.',
  }),
  ...rows({
    schemaFile: 'guest.schema.ts',
    exportNames: [
      'guestNetworkPressureRecords',
      'guestQualifiedScans',
      'guestResponseExperienceSnapshots',
      'guestResponseIntegrityDecisions',
      'guestResponseSessionBindings',
      'guestResponses',
    ],
    owner: 'guest',
    disposition: 'active_authority',
    authority: 'GST-01',
  }),
  ...rows({
    schemaFile: 'guest.schema.ts',
    exportNames: ['guestContactRequestRevealAudits'],
    owner: 'guest',
    disposition: 'recoverable_archive',
    authority: 'GST-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'guest.schema.ts',
    exportNames: ['guestContactRequests', 'guestResponsePrivateFeedback'],
    owner: 'guest',
    disposition: 'erasable_source_content',
    authority: 'GST-01/LIF-01',
    exitCriteria: ERASE_WITH_OWNER,
  }),
  ...rows({
    schemaFile: 'inbox.schema.ts',
    exportNames: [
      'inboxAssignmentHistory',
      'inboxHandlingCycleResponseTargets',
      'inboxHandlingCycles',
      'inboxItems',
      'inboxPrivateFeedbackTargetPropertyOverrides',
      'inboxResponseTargetOrganizationPolicies',
      'inboxResponseTargetReminders',
    ],
    owner: 'inbox',
    disposition: 'active_authority',
    authority: 'IBX-01',
  }),
  ...rows({
    schemaFile: 'inbox-workspace.schema.ts',
    exportNames: ['inboxNotes', 'inboxUserViews'],
    owner: 'inbox',
    disposition: 'active_authority',
    authority: 'IBX-01',
  }),
  ...rows({
    schemaFile: 'inbox.schema.ts',
    exportNames: ['inboxFeedbackHandlingOutcomes', 'inboxHandlingCycleTransitions'],
    owner: 'inbox',
    disposition: 'recoverable_archive',
    authority: 'IBX-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    // The two triage decision logs: who escalated an item and who set its
    // priority (ADR 0071). Append-only, content-free, and deleted with their
    // item by cascade; the manager priority columns themselves sit on
    // `inboxItems` above, under its active authority.
    schemaFile: 'inbox-triage-history.schema.ts',
    exportNames: ['inboxEscalationHistory', 'inboxPriorityHistory'],
    owner: 'inbox',
    disposition: 'recoverable_archive',
    authority: 'IBX-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    // The audit ledger beside a Response Target that must not count: append-only,
    // content-free, deleted only by the cascade from its target, and exported
    // with the target row it excludes.
    schemaFile: 'inbox-response-target-exclusions.schema.ts',
    exportNames: ['inboxResponseTargetExclusions'],
    owner: 'inbox',
    disposition: 'recoverable_archive',
    authority: 'IBX-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'merchant-ai-notice-update.schema.ts',
    exportNames: ['merchantAiNoticeUpdateReceipts'],
    owner: 'identity',
    disposition: 'active_authority',
    authority: 'AI-01',
    exitCriteria: 'Erased with the Organization.',
  }),
  ...rows({
    schemaFile: 'merchant-ai-authorization.schema.ts',
    // The decision deferral is Merchant AI authorization state beside the
    // head: organization-scoped (so the tenant-predicate canary governs it),
    // erased with the Property or the Organization by Identity (its only
    // writer), and withheld from export with the rest of the authorization
    // control plane.
    exportNames: ['merchantAiDecisionDeferrals', 'merchantAiEnablement'],
    owner: 'ai',
    disposition: 'active_authority',
    authority: 'AI-01',
  }),
  ...rows({
    schemaFile: 'merchant-ai-authorization.schema.ts',
    exportNames: ['merchantAiConsentEvidence'],
    owner: 'ai',
    disposition: 'recoverable_archive',
    authority: 'AI-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'metric.schema.ts',
    exportNames: [
      'metricCorrections',
      'metricReadings',
      'metricCurrentGoogleReputationSnapshots',
    ],
    owner: 'reporting',
    disposition: 'active_authority',
    authority: 'MET-01',
  }),
  ...rows({
    schemaFile: 'product-updates.schema.ts',
    exportNames: ['productUpdateSettings', 'productUpdateReceipts'],
    owner: 'identity',
    disposition: 'active_authority',
    authority: 'PR-2',
    exitCriteria:
      'Personal update preferences and receipts are exported and erased with the Organization.',
  }),
  ...rows({
    schemaFile: 'notification.schema.ts',
    exportNames: [
      'notificationDigestBatchMembers',
      'notificationDigestBatches',
      'notificationEmailQueue',
      'notificationEmailSuppressions',
      'notificationPreferences',
      'notificationPropertyDeliveryWindows',
      'notificationUnsubscribeScopes',
      'notificationUserSettings',
      'notifications',
    ],
    owner: 'feed',
    disposition: 'active_authority',
    authority: 'NTF-01',
  }),
  ...rows({
    schemaFile: 'notification.schema.ts',
    exportNames: ['notificationEmailSuppressionRemovals'],
    owner: 'feed',
    disposition: 'active_authority',
    authority: 'NTF-01',
    exitCriteria:
      'Keyed address digest and a time, owned by no Organization: kept so a delayed bounce cannot suppress an address the provider lifted. Replaced in place, so it grows with addresses, not events. Removed only when the address is forgotten outright; Organization purge leaves it.',
  }),
  ...rows({
    schemaFile: 'notification.schema.ts',
    exportNames: ['resendWebhookDeliveries'],
    owner: 'feed',
    disposition: 'active_authority',
    authority: 'NTF-01',
    exitCriteria:
      'Provider delivery ids only, owned by no Organization. The retention sweep deletes a row seven days after it was applied, outlasting the provider retry window; Organization purge leaves it.',
  }),
  ...rows({
    schemaFile: 'backup-erasure-ledger.schema.ts',
    exportNames: ['backupErasureLedger'],
    owner: 'identity',
    disposition: 'recoverable_archive',
    authority: 'LIF-01',
    exitCriteria:
      'Content-free evidence that must OUTLIVE the data it describes: the restore resurrection fence replays these entries before a restored cell may be declared verified, so erasing the ledger would let purged data come back through a restore. Retained until counsel approves a retention horizon that is strictly longer than the longest backup retention window.',
  }),
  ...rows({
    schemaFile: 'outbox.schema.ts',
    exportNames: ['eventConsumerReceipts', 'idempotencyReceipts', 'outboxEvents'],
    owner: 'platform',
    disposition: 'active_authority',
    authority: 'ARC-01',
    exitCriteria:
      'Settled outbox events age out with the 30-day outbox retention; erasure does not delete them early. Events a restore fenced are never delivered and never age out: Organization closure deletes them, and a Property erasure leaves them until then.',
  }),
  ...rows({
    schemaFile: 'staff-accounts.schema.ts',
    exportNames: ['staffAddressLeases', 'staffOnboardings', 'staffPropertySettings'],
    owner: 'identity',
    disposition: 'active_authority',
    authority: 'ADR 0076',
    exitCriteria: 'Erased with the Property or the Organization.',
  }),
  ...rows({
    schemaFile: 'people-access.schema.ts',
    exportNames: [
      'portalGroupMemberships',
      'portalResponsibilities',
      'staffParticipants',
      'staffParticipations',
      'staffUserLinks',
    ],
    owner: 'identity',
    disposition: 'active_authority',
    authority: 'PPL-01',
    exitCriteria:
      'Participations, responsibilities and Portal Group memberships are erased with the Property; the whole directory with the Organization; one person with the participant scope.',
  }),
  ...rows({
    schemaFile: 'policy.schema.ts',
    exportNames: ['propertyAccessGrant'],
    owner: 'identity',
    disposition: 'active_authority',
    authority: 'SAFE-02/PPL-01',
    exitCriteria: 'Erased with the Property or the Organization.',
  }),
  ...rows({
    schemaFile: 'portal-group.schema.ts',
    exportNames: ['portalGroups'],
    owner: 'portal',
    disposition: 'active_authority',
    authority: 'POR-01',
  }),
  ...rows({
    schemaFile: 'portal-group.schema.ts',
    exportNames: ['portalGroupHistory'],
    owner: 'portal',
    disposition: 'recoverable_archive',
    authority: 'POR-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'portal.schema.ts',
    exportNames: [
      'portalAccessArtifacts',
      'portalApprovedDestinations',
      'portalLinkCategories',
      'portalLinks',
      'portalResponsibleManagers',
      'portalTokens',
      'portals',
    ],
    owner: 'portal',
    disposition: 'active_authority',
    authority: 'POR-01/SAFE-01',
  }),
  ...rows({
    schemaFile: 'portal.schema.ts',
    exportNames: ['portalAddressDownloads', 'portalHealthIntervals'],
    owner: 'portal',
    disposition: 'recoverable_archive',
    authority: 'POR-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'portal-last-print.schema.ts',
    exportNames: ['portalLastPrints'],
    owner: 'portal',
    disposition: 'active_authority',
    authority: 'POR-01',
    exitCriteria:
      "A remembered choice and a day, never an address or a file. The Portal lifecycle contributor deletes the Organization's rows at purge, and the Portal foreign key removes a row with its Portal.",
  }),
  ...rows({
    schemaFile: 'portal-print-wording.schema.ts',
    exportNames: ['portalPrintWordings'],
    owner: 'portal',
    disposition: 'active_authority',
    authority: 'POR-01',
    exitCriteria:
      "A saved wording id and the manager's words, never an address, a file or who saved it. The Portal lifecycle contributor deletes the Organization's rows at purge, and the Portal foreign key removes a row with its Portal.",
  }),
  ...rows({
    schemaFile: 'portal-publication.schema.ts',
    exportNames: [
      'portalPageEdits',
      'portalPendingContentChanges',
      'portalPublicationActivations',
      'portalPublicationSnapshots',
    ],
    owner: 'portal',
    disposition: 'recoverable_archive',
    authority: 'POR-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'portal.schema.ts',
    exportNames: [
      'portalLocalizedOverrides',
      'propertyPortalBrandContents',
      'propertyPortalBrandProfiles',
    ],
    owner: 'portal',
    disposition: 'erasable_source_content',
    authority: 'POR-01/LIF-01',
    exitCriteria: ERASE_WITH_OWNER,
  }),
  ...rows({
    // A Portal's own photo, colours and name and logo (ADR 0070): source content
    // of the Portal like its wording overrides, erased with the Organization.
    schemaFile: 'portal-look.schema.ts',
    exportNames: ['portalLookOverrides'],
    owner: 'portal',
    disposition: 'erasable_source_content',
    authority: 'POR-01/LIF-01',
    exitCriteria: ERASE_WITH_OWNER,
  }),
  ...rows({
    schemaFile: 'portal-localization.schema.ts',
    exportNames: ['portalLinkTexts'],
    owner: 'portal',
    disposition: 'erasable_source_content',
    authority: 'POR-01/LIF-01',
    exitCriteria: ERASE_WITH_OWNER,
  }),
  ...rows({
    schemaFile: 'portal-assets.schema.ts',
    exportNames: ['portalMediaAssets'],
    owner: 'portal',
    disposition: 'erasable_source_content',
    authority: 'POR-01/LIF-01',
    exitCriteria: ERASE_WITH_OWNER,
  }),
  ...rows({
    schemaFile: 'property.schema.ts',
    exportNames: ['properties', 'propertyResponsibleManagers'],
    owner: 'property',
    disposition: 'active_authority',
    authority: 'PPL-01/LIF-01',
    exitCriteria:
      'Property erasure and Organization closure leave a content-free tombstone per Property and delete its Responsible Managers.',
  }),
  ...rows({
    schemaFile: 'recovery.schema.ts',
    exportNames: ['recoveryRuns', 'reviewLifecycleRecoveryExecutions'],
    owner: 'platform',
    disposition: 'recoverable_archive',
    authority: 'SAFE-03/REG-04/REV-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'reply-library.schema.ts',
    exportNames: ['replyAiFrameReservations'],
    owner: 'review',
    disposition: 'active_authority',
    authority: 'Reply drafting v2 contract (B1, dark)',
    exitCriteria:
      'Content-free option identities only. Unadopted reservations are eligible for fifteen minutes and pruned on the next generation; adopted usage survives edits until Property deletion cascades it. No source/manager text and no manager-authored export.',
  }),
  ...rows({
    schemaFile: 'reply-library.schema.ts',
    exportNames: [
      'organizationReplyVoices',
      'propertyReplyVoices',
      'replyTemplateRevisions',
      'replyTemplates',
      'replyTemplateVisibility',
      'replyTemplateWordings',
    ],
    owner: 'review',
    disposition: 'active_authority',
    authority: 'RPL-01/LIF-01',
    exitCriteria:
      "The Review lifecycle contributor deletes the Organization's rows at purge; nothing else removes them, and they RESTRICT the Property delete until it has.",
  }),
  ...rows({
    schemaFile: 'reply-scenario-voice.schema.ts',
    exportNames: ['replyScenarioVoices', 'replyVoiceDetails'],
    owner: 'review',
    disposition: 'active_authority',
    authority: 'Property reply voice B/RPL-01/LIF-01',
    exitCriteria:
      "Choices an admin saved for one Property, review case, language and topic, and the contact and signer details an admin confirmed. They hold no review text, history or source evidence. An absent choice inherits, and a reset deletes only the confirmed choices. A detail leaves only once no choice names it. The Review lifecycle contributor counts, exports and deletes them with the Property's voice at Property erasure and Organization closure.",
  }),
  ...rows({
    schemaFile: 'reply-scenario-voice.schema.ts',
    exportNames: ['replyLibraryRotation'],
    owner: 'review',
    disposition: 'active_authority',
    authority: 'Property reply voice B/RPL-01/LIF-01',
    exitCriteria:
      "One order of active library keys per Property and option set, oldest first, with no review, reply, guest or time. Retired keys and obsolete sets are pruned. It is never used to rebuild a lost selection, identify a guest or teach reply style. The Review lifecycle contributor counts, exports and deletes it with the Property's reply library.",
  }),
  ...rows({
    schemaFile: 'reply-local-selections.schema.ts',
    exportNames: ['replyLocalSelections'],
    owner: 'review',
    disposition: 'erasable_source_content',
    authority: 'Property reply voice D/RPL-01/LIF-01',
    exitCriteria:
      'The Review owns one short-lived wording choice per Reply. Remove on replacement, invalidation, confirmed publication, source expiry, restore, or erasure of the Reply or source. Its opaque identifier cannot restore a retired choice.',
  }),
  ...rows({
    schemaFile: 'review-sync.schema.ts',
    exportNames: [
      'retentionRuns',
      'reviewFirstSightings',
      'reviewRefreshRuns',
      'reviewSyncRuns',
      'reviewSyncState',
    ],
    owner: 'review',
    disposition: 'active_authority',
    authority: 'GGL-01/REV-01/ARC-02',
  }),
  ...rows({
    schemaFile: 'review.schema.ts',
    exportNames: [
      'googleReplyObservationHeads',
      'replies',
      'replyPublicationAttempts',
      'replyPublicationAuthorizations',
      'reviewAiAnalysisHeads',
      'reviewProviderDeletionCandidates',
      'reviewProviderHistoryCutoffs',
      'reviewProviderSnapshotRuns',
      'reviewProviderSubjectHmacKeyVersions',
      'reviewProviderSubjects',
      'reviews',
    ],
    owner: 'review',
    disposition: 'active_authority',
    authority: 'REV-01/RPL-01',
  }),
  ...rows({
    schemaFile: 'review.schema.ts',
    exportNames: [
      'googleReplyObservations',
      'materialReviewRevisions',
      'reviewProviderSnapshotMembers',
    ],
    owner: 'review',
    disposition: 'recoverable_archive',
    authority: 'REV-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'review.schema.ts',
    exportNames: ['reviewSourceObservations'],
    owner: 'review',
    disposition: 'recoverable_archive',
    authority: 'REV-01/ADR 0055',
    exitCriteria:
      "One row per state Google showed, not per read (ADR 0055, note 2026-10-24). A superseded copy keeps its digests, comparison and revision as history, and the review_source_observations.superseded_expired retention subject blanks its provider content once the 30-day clock of the last fetch that returned it has passed. The newest row is the Review's current content and follows the Review lifecycle. Include it in scoped export, restore, retention and erasure evidence.",
  }),
  ...rows({
    schemaFile: 'review-analysis-released-sequences.schema.ts',
    exportNames: ['reviewAiAnalysisReleasedSequences'],
    owner: 'review',
    disposition: 'active_authority',
    authority: 'REV-01',
  }),
  ...rows({
    schemaFile: 'review-reputation.schema.ts',
    exportNames: ['reviewGoogleReputationSnapshotFacts'],
    owner: 'review',
    disposition: 'recoverable_archive',
    authority: 'REV-01',
    exitCriteria: RETAINED_HISTORY,
  }),
  ...rows({
    schemaFile: 'review-source-content.schema.ts',
    exportNames: ['reviewSourceContents'],
    owner: 'review',
    disposition: 'erasable_source_content',
    authority: 'REV-01/LIF-01',
    exitCriteria: ERASE_WITH_OWNER,
  }),
] satisfies ReadonlyArray<DataFateRow>)
