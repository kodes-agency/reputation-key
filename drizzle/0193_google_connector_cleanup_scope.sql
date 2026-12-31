-- migrate:contract dc0d59bf3aea02184507706fd4f79965b32e0af8
-- The additive cutoff lets cleanup survive reauthorization before delivery.
CREATE OR REPLACE FUNCTION public.fence_google_connector_departure_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_cause text;
  v_event_cause text;
  -- ECMAScript String.trim() in isOwnerToken, independent of the database locale.
  v_padding CONSTANT text := E'[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*';
  v_owner_pattern CONSTANT text := '(^|,)' || v_padding || 'owner' || v_padding || '(,|$)';
  v_old_is_owner boolean;
  v_new_is_owner boolean;
  v_occurred_at timestamptz := clock_timestamp();
BEGIN
  v_old_is_owner := COALESCE(OLD."role", '') COLLATE "C" ~* v_owner_pattern;

  IF TG_OP = 'DELETE' THEN
    v_cause := 'connector_departure_member_removed';
    v_event_cause := 'member_removed';
  ELSE
    v_new_is_owner := COALESCE(NEW."role", '') COLLATE "C" ~* v_owner_pattern;
    IF NOT v_old_is_owner OR v_new_is_owner THEN
      RETURN NEW;
    END IF;
    v_cause := 'connector_departure_account_admin_role_lost';
    v_event_cause := 'account_admin_role_lost';
  END IF;

  WITH transitioned AS MATERIALIZED (
    UPDATE public.google_connections AS connection
    SET
      status = 'reauth_required',
      lifecycle_version = connection.lifecycle_version + 1,
      access_version = connection.access_version + 1,
      status_reason = v_cause,
      status_changed_at = v_occurred_at,
      updated_at = v_occurred_at
    WHERE connection.organization_id = OLD."organizationId"
      AND COALESCE(
        connection.credential_authorized_by,
        connection.connected_by
      ) = OLD."userId"
      AND connection.credential_use_state = 'active'
      AND connection.status NOT IN (
        'reauth_required',
        'disconnecting',
        'disconnected'
      )
    RETURNING connection.id, connection.organization_id, connection.lifecycle_version
  ), facts AS (
    SELECT
      gen_random_uuid() AS event_id,
      transitioned.id AS connection_id,
      transitioned.organization_id,
      transitioned.lifecycle_version
    FROM transitioned
  )
  INSERT INTO public.outbox_events (
    id,
    event_type,
    event_version,
    payload,
    organization_id,
    property_id,
    source_context,
    source_aggregate_id,
    created_at
  )
  SELECT
    facts.event_id,
    'integration.google_account.reauthorization_required',
    1,
    jsonb_build_object(
      'connectionId', facts.connection_id::text,
      'throughLifecycleVersion', facts.lifecycle_version,
      'organizationId', facts.organization_id,
      'cause', v_event_cause,
      'occurredAt', to_char(
        v_occurred_at AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
      ),
      'correlationId', NULL
    ),
    facts.organization_id,
    NULL,
    'integration',
    facts.connection_id::text,
    v_occurred_at
  FROM facts;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$function$
;
