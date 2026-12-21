// Migratable schema barrel — every table drizzle-kit manages (BQC-5.4).
//
// drizzle.config.ts points HERE, not at schema/index.ts: this barrel exports
// Every app-owned table across every module is exported here (no
// tablesFilter whitelist — the barrel itself is the boundary). The auth tables
// (user, session, account, verification, organization, member, invitation)
// live in ./auth.ts, mirror the pinned Better Auth runtime's schema, and are
// deliberately NOT exported here.
//
// Keep this barrel in lockstep with ./index.ts minus ./auth.ts — the semantic
// drift test (../migration-verification.test.ts) fails if a migration-owned
// table is missing from the model.

export * from './ai.schema'
export * from './ai-review-analysis-enrollments.schema'
export * from './ai-review-analysis-backlog.schema'
export * from './ai-draft-measurements.schema'
export * from './ai-review-analysis-v3.schema'
export * from './ai-property-issue-groups.schema'
export * from './ai-review-analysis-corrections.schema'
export * from './activity.schema'
export * from './audit'
export * from './audit-events.schema'
export * from './beta-feedback-masked-layout.schema'
export * from './beta-feedback-triage.schema'
export * from './dac.schema'
export * from './goal.schema'
export * from './google-connection.schema'
export * from './google-import-discovery.schema'
export * from './google-import.schema'
export * from './google-content-control.schema'
export * from './guest.schema'
export * from './inbox.schema'
export * from './inbox-triage-history.schema'
export * from './inbox-workspace.schema'
export * from './inbox-response-target-exclusions.schema'
export * from './organization-lifecycle.schema'
export * from './backup-erasure-ledger.schema'
export * from './metric.schema'
export * from './notification.schema'
export * from './outbox.schema'
export * from './people-access.schema'
export * from './policy.schema'
export * from './merchant-ai-authorization.schema'
export * from './merchant-ai-notice-update.schema'
export * from './portal.schema'
export * from './portal-publication.schema'
export * from './portal-localization.schema'
export * from './portal-assets.schema'
export * from './portal-group.schema'
export * from './portal-last-print.schema'
export * from './portal-print-wording.schema'
export * from './portal-look.schema'
export * from './property.schema'
export * from './recovery.schema'
export * from './review.schema'
export * from './review-analysis-released-sequences.schema'
export * from './review-source-content.schema'
export * from './review-reputation.schema'
export * from './reply-library.schema'
export * from './reply-scenario-voice.schema'
export * from './reply-local-selections.schema'
export * from './review-sync.schema'
export * from './product-updates.schema'

export * from './staff-accounts.schema'

export * from './work-items.schema'

export * from './google-notification-account.schema'
