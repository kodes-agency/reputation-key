-- migrate:contract f6f6300ca27975f9899cf0210c4a0d039d05fddb
-- Rows stored under the 18 timezone names IANA has replaced. This server does not
-- know them, so a query with AT TIME ZONE on such a row fails as a whole. The named
-- commit writes only the modern names and reads a row under either name.
-- Data only. Goal versions and their months are left out: none holds an old name,
-- and a closed month cannot be changed.
WITH "zone" ("old_name", "name") AS (
  VALUES
    ('Africa/Asmera', 'Africa/Asmara'),
    ('America/Buenos_Aires', 'America/Argentina/Buenos_Aires'),
    ('America/Catamarca', 'America/Argentina/Catamarca'),
    ('America/Cordoba', 'America/Argentina/Cordoba'),
    ('America/Godthab', 'America/Nuuk'),
    ('America/Indianapolis', 'America/Indiana/Indianapolis'),
    ('America/Jujuy', 'America/Argentina/Jujuy'),
    ('America/Louisville', 'America/Kentucky/Louisville'),
    ('America/Mendoza', 'America/Argentina/Mendoza'),
    ('Asia/Calcutta', 'Asia/Kolkata'),
    ('Asia/Katmandu', 'Asia/Kathmandu'),
    ('Asia/Rangoon', 'Asia/Yangon'),
    ('Asia/Saigon', 'Asia/Ho_Chi_Minh'),
    ('Atlantic/Faeroe', 'Atlantic/Faroe'),
    ('Europe/Kiev', 'Europe/Kyiv'),
    ('Pacific/Enderbury', 'Pacific/Kanton'),
    ('Pacific/Ponape', 'Pacific/Pohnpei'),
    ('Pacific/Truk', 'Pacific/Chuuk')
), "renamed_property" AS (
  UPDATE "properties" SET "timezone" = "zone"."name"
  FROM "zone" WHERE "timezone" = "zone"."old_name"
), "renamed_profile" AS (
  UPDATE "ai_property_processing_profiles" SET "timezone" = "zone"."name"
  FROM "zone" WHERE "timezone" = "zone"."old_name"
), "renamed_import_item" AS (
  UPDATE "google_import_items" SET "timezone" = "zone"."name"
  FROM "zone" WHERE "timezone" = "zone"."old_name"
)
UPDATE "notification_user_settings" SET "timezone" = "zone"."name"
FROM "zone" WHERE "timezone" = "zone"."old_name";
