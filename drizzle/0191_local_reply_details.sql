-- migrate:contract dc0d59bf3aea02184507706fd4f79965b32e0af8
-- Old and new readers resolve property overrides before account overrides.
-- Historical account rows do not say whether public details were confirmed
-- as defaults or simply saved at the first property. Keep today's values on
-- today's properties. New properties need a fresh, deliberate account choice.
SET LOCAL statement_timeout = '30s';
--> statement-breakpoint
LOCK TABLE organization_reply_voices, property_reply_voices IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
WITH inherited AS (
  SELECT a.organization_id, p.id, a.updated_by,
         a.contact, a.signer_name, a.signer_title, a.business_name_short,
         ARRAY(
           SELECT field
           FROM (VALUES
             ('contact', a.contact), ('signerName', a.signer_name),
             ('signerTitle', a.signer_title), ('businessNameShort', a.business_name_short)
           ) AS detail(field, value)
           WHERE value IS NOT NULL AND field = ANY(a.overridden_fields)
             AND NOT field = ANY(COALESCE(v.overridden_fields, '{}'))
         ) AS fields
  FROM organization_reply_voices a
  JOIN properties p ON p.organization_id = a.organization_id AND p.deleted_at IS NULL
  LEFT JOIN property_reply_voices v ON v.organization_id = a.organization_id AND v.property_id = p.id
  WHERE a.overridden_fields && '{contact,signerName,signerTitle,businessNameShort}'
)
INSERT INTO property_reply_voices AS v
  (organization_id, property_id, updated_by, overridden_fields, contact, signer_name, signer_title, business_name_short)
SELECT organization_id, id, updated_by, fields,
       CASE WHEN 'contact' = ANY(fields) THEN contact END,
       CASE WHEN 'signerName' = ANY(fields) THEN signer_name END,
       CASE WHEN 'signerTitle' = ANY(fields) THEN signer_title END,
       CASE WHEN 'businessNameShort' = ANY(fields) THEN business_name_short END
FROM inherited WHERE cardinality(fields) > 0
ON CONFLICT (organization_id, property_id) DO UPDATE SET
  contact = COALESCE(EXCLUDED.contact, v.contact),
  signer_name = COALESCE(EXCLUDED.signer_name, v.signer_name),
  signer_title = COALESCE(EXCLUDED.signer_title, v.signer_title),
  business_name_short = COALESCE(EXCLUDED.business_name_short, v.business_name_short),
  overridden_fields = v.overridden_fields || EXCLUDED.overridden_fields,
  version = v.version + 1,
  updated_at = now();
--> statement-breakpoint
-- Retire only the override markers. Keep the underlying record and advance its
-- revision so no pre-migration editor can overwrite the new scope.
UPDATE organization_reply_voices
SET overridden_fields = ARRAY(
      SELECT field FROM unnest(overridden_fields) AS field
      WHERE field NOT IN ('contact','signerName','signerTitle','businessNameShort')
    ),
    version = version + 1,
    updated_at = now()
WHERE overridden_fields && '{contact,signerName,signerTitle,businessNameShort}';
