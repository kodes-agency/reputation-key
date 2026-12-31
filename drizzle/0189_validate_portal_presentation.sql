ALTER TABLE "property_portal_brand_profiles"
  VALIDATE CONSTRAINT "property_portal_brand_profiles_layout_valid",
  VALIDATE CONSTRAINT "property_portal_brand_profiles_question_valid";
--> statement-breakpoint
ALTER TABLE "portal_look_overrides"
  VALIDATE CONSTRAINT "portal_look_overrides_layout_valid",
  VALIDATE CONSTRAINT "portal_look_overrides_question_valid";
