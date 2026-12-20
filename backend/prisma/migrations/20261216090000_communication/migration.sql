-- Announcements, notifications (in-app and outgoing), templates and preferences.
CREATE TABLE "announcements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "body" VARCHAR(4000) NOT NULL,
    "audience" VARCHAR(10) NOT NULL,
    "class_id" UUID,
    "status" VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
    "publish_at" TIMESTAMPTZ(3),
    "published_at" TIMESTAMPTZ(3),
    "source" VARCHAR(8) NOT NULL DEFAULT 'ONLINE',
    "author_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "announcements_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "announcements_school_id_id_key" ON "announcements"("school_id", "id");

CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "channel" VARCHAR(6) NOT NULL,
    "category" VARCHAR(12) NOT NULL,
    "membership_id" UUID,
    "recipient_email" VARCHAR(254),
    "recipient_name" VARCHAR(200) NOT NULL,
    "subject" VARCHAR(200) NOT NULL,
    "body" VARCHAR(4200) NOT NULL,
    "link" VARCHAR(100),
    "source_id" UUID,
    "dedupe_key" VARCHAR(200) NOT NULL,
    "status" VARCHAR(9) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_until" TIMESTAMPTZ(3),
    "last_error" VARCHAR(200),
    "sent_at" TIMESTAMPTZ(3),
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notifications_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "notifications_school_id_id_key" ON "notifications"("school_id", "id");

CREATE TABLE "notification_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "event" VARCHAR(30) NOT NULL,
    "subject" VARCHAR(150) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notification_templates_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "notification_templates_school_id_id_key" ON "notification_templates"("school_id", "id");

CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "category" VARCHAR(12) NOT NULL,
    "in_app" BOOLEAN NOT NULL DEFAULT true,
    "email" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notification_preferences_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "notification_preferences_school_id_id_key" ON "notification_preferences"("school_id", "id");

CREATE INDEX "announcements_school_id_status_publish_at_idx" ON "announcements"("school_id", "status", "publish_at");
CREATE UNIQUE INDEX "notifications_school_id_dedupe_key_key" ON "notifications"("school_id", "dedupe_key");
CREATE INDEX "notifications_school_id_membership_id_created_at_idx" ON "notifications"("school_id", "membership_id", "created_at");
CREATE INDEX "notifications_school_id_status_next_attempt_at_idx" ON "notifications"("school_id", "status", "next_attempt_at");
CREATE UNIQUE INDEX "notification_templates_school_id_event_key" ON "notification_templates"("school_id", "event");
CREATE UNIQUE INDEX "notification_preferences_school_id_membership_id_category_key" ON "notification_preferences"("school_id", "membership_id", "category");
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_school_id_class_id_fkey"
  FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_school_id_membership_id_fkey"
  FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_school_id_membership_id_fkey"
  FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "announcements" ADD CONSTRAINT "announcements_values" CHECK (
  audience IN ('EVERYONE', 'STAFF', 'PARENTS', 'STUDENTS', 'CLASS')
  AND (audience = 'CLASS') = (class_id IS NOT NULL)
  AND status IN ('DRAFT', 'SCHEDULED', 'PUBLISHED', 'WITHDRAWN')
  AND source IN ('ONLINE', 'OFFLINE')
  AND (status <> 'SCHEDULED' OR publish_at IS NOT NULL)
  AND (status <> 'PUBLISHED' OR published_at IS NOT NULL));

-- "Delivered" is claimed only for the in-app inbox. An e-mail or SMS can be at most SENT
-- (handed to the provider): no delivery receipts exist.
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_values" CHECK (
  channel IN ('IN_APP', 'EMAIL', 'SMS')
  AND status IN ('QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'FAILED', 'SKIPPED', 'CANCELLED')
  AND (channel <> 'IN_APP' OR (membership_id IS NOT NULL AND status IN ('DELIVERED', 'CANCELLED')))
  AND (channel = 'IN_APP' OR status <> 'DELIVERED'));

CREATE TRIGGER "notifications_fixed" BEFORE UPDATE ON "notifications"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('channel', 'category', 'membership_id', 'recipient_email', 'subject', 'body', 'dedupe_key');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['announcements', 'notifications', 'notification_templates', 'notification_preferences'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
  -- A device that queued an announcement offline learns what became of it.
  CREATE TRIGGER "announcements_change_log" AFTER INSERT OR UPDATE OR DELETE ON "announcements"
    FOR EACH ROW EXECUTE FUNCTION trg_change_log();
END $$;
