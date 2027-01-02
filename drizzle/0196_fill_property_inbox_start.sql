-- migrate:contract b6702d6cd11a689f1d3f35940d34dd618cf02172
-- Every Property that has or had a Google link gets the line an import sets: its
-- own midnight 30 days before the day it was added. It counts as answered, so
-- setup does not ask about it, also when its Google account is connected again.
-- A line or an answer that is already there stays. The release that sets both
-- columns at an import runs on web and worker first, so no Property is missed.
-- A timezone this server does not know would stop the release: it counts as UTC.
SET LOCAL statement_timeout = '30s';
--> statement-breakpoint
UPDATE properties
SET inbox_starts_at = COALESCE(
      inbox_starts_at,
      ((created_at AT TIME ZONE zone.name)::date - 30)::timestamp AT TIME ZONE zone.name
    ),
    inbox_history = '30_days'
FROM (
  SELECT property.id, COALESCE(known.name, 'UTC') AS name
  FROM properties AS property
  LEFT JOIN pg_timezone_names AS known ON known.name = property.timezone
) AS zone
WHERE zone.id = properties.id
  AND inbox_history IS NULL AND google_binding_state <> 'unbound';
