ALTER TABLE "property_portal_brand_profiles"
  ADD COLUMN "guest_layout" varchar(16),
  ADD CONSTRAINT "property_portal_brand_profiles_layout_valid" CHECK ("property_portal_brand_profiles"."guest_layout" IN ('heritage', 'poster', 'studio')) NOT VALID,
  ADD COLUMN "rating_question" varchar(16),
  ADD CONSTRAINT "property_portal_brand_profiles_question_valid" CHECK ("property_portal_brand_profiles"."rating_question" IN ('stay', 'visit', 'appointment', 'experience')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "portal_look_overrides"
  ADD COLUMN "guest_layout" varchar(16),
  ADD CONSTRAINT "portal_look_overrides_layout_valid" CHECK ("portal_look_overrides"."guest_layout" IN ('heritage', 'poster', 'studio')) NOT VALID,
  ADD COLUMN "rating_question" varchar(16),
  ADD CONSTRAINT "portal_look_overrides_question_valid" CHECK ("portal_look_overrides"."rating_question" IN ('stay', 'visit', 'appointment', 'experience')) NOT VALID;
