-- Property reply voice B: manual settings only.
--
-- property_reply_voices gains two split flags, off by default, so a property
-- can set the 1–2 and 4–5 star groups star by star. A constant default adds the
-- columns without rewriting rows; older images neither read nor write them.
--
-- Three new tables, empty when created, which no released image reads:
-- reply_voice_details holds contacts and signers an admin confirmed at one
-- property; reply_scenario_voices holds sparse choices for one case, language
-- and topic, with contact and signer references that must name a detail of the
-- right kind at the same property; reply_library_rotation holds the order of
-- the active library keys of one option set, oldest use first. Every reference
-- carries the account and property together and restricts deletion, so a
-- property's rows leave only through its rights erasure.
--
-- No backfill: nothing is confirmed or copied from legacy voice fields.
-- Roll forward, never back.
ALTER TABLE "property_reply_voices" ADD COLUMN "split_low" boolean DEFAULT false NOT NULL, ADD COLUMN "split_high" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE "reply_voice_details" (
	"organization_id" varchar(255) NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"kind" varchar(16) NOT NULL,
	"label" varchar(80) NOT NULL,
	"forms" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"confirmed_by" varchar(255) NOT NULL,
	"confirmed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "reply_voice_details_pk" PRIMARY KEY("organization_id","property_id","id"),
	CONSTRAINT "reply_voice_details_kind_key" UNIQUE("organization_id","property_id","id","kind"),
	CONSTRAINT "reply_voice_details_property_tenant_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action,
	CONSTRAINT "reply_voice_details_kind_valid" CHECK ("reply_voice_details"."kind" IN ('contact', 'signer')),
	CONSTRAINT "reply_voice_details_label_valid" CHECK (char_length("reply_voice_details"."label") BETWEEN 1 AND 80 AND "reply_voice_details"."label" = btrim("reply_voice_details"."label")),
	CONSTRAINT "reply_voice_details_forms_valid" CHECK (jsonb_typeof("reply_voice_details"."forms") = 'object' AND "reply_voice_details"."forms" <> '{}'::jsonb AND octet_length("reply_voice_details"."forms"::text) <= 8192),
	CONSTRAINT "reply_voice_details_revision_positive" CHECK ("reply_voice_details"."revision" >= 1),
	CONSTRAINT "reply_voice_details_confirmed_by_valid" CHECK (char_length(btrim("reply_voice_details"."confirmed_by")) > 0)
);--> statement-breakpoint
CREATE TABLE "reply_scenario_voices" (
	"organization_id" varchar(255) NOT NULL,
	"property_id" uuid NOT NULL,
	"scenario" varchar(24) NOT NULL,
	"language" varchar(16) NOT NULL,
	"topic" varchar(24) DEFAULT 'base' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"contact_id" uuid,
	"contact_kind" varchar(16) DEFAULT 'contact' NOT NULL,
	"signer_id" uuid,
	"signer_kind" varchar(16) DEFAULT 'signer' NOT NULL,
	CONSTRAINT "reply_scenario_voices_pk" PRIMARY KEY("organization_id","property_id","scenario","language","topic"),
	CONSTRAINT "reply_scenario_voices_property_voice_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."property_reply_voices"("organization_id","property_id") ON DELETE restrict ON UPDATE no action,
	CONSTRAINT "reply_scenario_voices_contact_fk" FOREIGN KEY ("organization_id","property_id","contact_id","contact_kind") REFERENCES "public"."reply_voice_details"("organization_id","property_id","id","kind") ON DELETE restrict ON UPDATE no action,
	CONSTRAINT "reply_scenario_voices_signer_fk" FOREIGN KEY ("organization_id","property_id","signer_id","signer_kind") REFERENCES "public"."reply_voice_details"("organization_id","property_id","id","kind") ON DELETE restrict ON UPDATE no action,
	CONSTRAINT "reply_scenario_voices_scenario_valid" CHECK ("reply_scenario_voices"."scenario" IN ('serious', 'money', 'complaint', 'mixed', 'praise_with_issue', 'praise', 'unclear', 'stars_1_2', 'stars_3', 'stars_4_5', 'star_1', 'star_2', 'star_4', 'star_5')),
	CONSTRAINT "reply_scenario_voices_language_valid" CHECK ("reply_scenario_voices"."language" IN ('all', 'en-Latn', 'es-Latn', 'bg-Cyrl')),
	CONSTRAINT "reply_scenario_voices_topic_valid" CHECK ("reply_scenario_voices"."topic" IN ('base', 'parking', 'waiting_time', 'room_cleanliness') AND ("reply_scenario_voices"."topic" = 'base' OR "reply_scenario_voices"."scenario" IN ('serious', 'money', 'complaint', 'mixed', 'praise_with_issue', 'praise', 'unclear'))),
	CONSTRAINT "reply_scenario_voices_settings_valid" CHECK (jsonb_typeof("reply_scenario_voices"."settings") = 'object' AND octet_length("reply_scenario_voices"."settings"::text) <= 8192),
	CONSTRAINT "reply_scenario_voices_explicit" CHECK ("reply_scenario_voices"."settings" <> '{}'::jsonb OR "reply_scenario_voices"."contact_id" IS NOT NULL OR "reply_scenario_voices"."signer_id" IS NOT NULL),
	CONSTRAINT "reply_scenario_voices_reference_kinds_valid" CHECK ("reply_scenario_voices"."contact_kind" = 'contact' AND "reply_scenario_voices"."signer_kind" = 'signer')
);--> statement-breakpoint
CREATE TABLE "reply_library_rotation" (
	"organization_id" varchar(255) NOT NULL,
	"property_id" uuid NOT NULL,
	"set_key" varchar(64) NOT NULL,
	"ordered_keys" text[] NOT NULL,
	CONSTRAINT "reply_library_rotation_pk" PRIMARY KEY("organization_id","property_id","set_key"),
	CONSTRAINT "reply_library_rotation_property_tenant_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action,
	CONSTRAINT "reply_library_rotation_set_key_valid" CHECK ("reply_library_rotation"."set_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "reply_library_rotation_keys_valid" CHECK (cardinality("reply_library_rotation"."ordered_keys") BETWEEN 1 AND 256 AND array_ndims("reply_library_rotation"."ordered_keys") = 1 AND array_position("reply_library_rotation"."ordered_keys", NULL) IS NULL AND array_position("reply_library_rotation"."ordered_keys", '') IS NULL)
);
