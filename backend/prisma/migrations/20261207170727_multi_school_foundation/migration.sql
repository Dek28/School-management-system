-- CreateEnum
CREATE TYPE "school_type" AS ENUM ('PRIMARY', 'SECONDARY', 'COMBINED');

-- CreateEnum
CREATE TYPE "school_status" AS ENUM ('PENDING_SETUP', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('INVITED', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "membership_status" AS ENUM ('INVITED', 'ACTIVE', 'SUSPENDED');

-- CreateTable
CREATE TABLE "schools" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "type" "school_type" NOT NULL,
    "email" VARCHAR(254),
    "phone" VARCHAR(30),
    "address_line1" VARCHAR(200),
    "address_line2" VARCHAR(200),
    "city" VARCHAR(100),
    "region" VARCHAR(100),
    "country" CHAR(2) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL,
    "default_language" VARCHAR(5) NOT NULL DEFAULT 'en',
    "default_currency" CHAR(3) NOT NULL,
    "status" "school_status" NOT NULL DEFAULT 'PENDING_SETUP',
    "registered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activated_at" TIMESTAMPTZ(3),
    "suspended_at" TIMESTAMPTZ(3),
    "suspension_reason" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "schools_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" VARCHAR(254) NOT NULL,
    "full_name" VARCHAR(200) NOT NULL,
    "status" "user_status" NOT NULL DEFAULT 'INVITED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "school_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "date_format" VARCHAR(20) NOT NULL DEFAULT 'DD/MM/YYYY',
    "time_format" VARCHAR(3) NOT NULL DEFAULT '24h',
    "week_starts_on" SMALLINT NOT NULL DEFAULT 6,
    "offline_grant_days" SMALLINT NOT NULL DEFAULT 7,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "school_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "school_branding" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "display_name" VARCHAR(200),
    "logo_url" VARCHAR(500),
    "primary_color" VARCHAR(7) NOT NULL DEFAULT '#2563EB',
    "sidebar_color" VARCHAR(7) NOT NULL DEFAULT '#11243D',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "school_branding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "school_branches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "address" VARCHAR(300),
    "phone" VARCHAR(30),
    "is_main" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "school_branches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "school_memberships" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "branch_id" UUID,
    "status" "membership_status" NOT NULL DEFAULT 'INVITED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "school_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "school_modules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "module_key" VARCHAR(40) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "school_modules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "number_sequences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "scope_key" VARCHAR(60) NOT NULL DEFAULT '',
    "next_value" BIGINT NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "number_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_log" (
    "seq" BIGSERIAL NOT NULL,
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),
    "school_id" UUID NOT NULL,
    "entity_type" VARCHAR(60) NOT NULL,
    "entity_id" UUID NOT NULL,
    "op" VARCHAR(10) NOT NULL,
    "version" INTEGER NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "change_log_pkey" PRIMARY KEY ("seq")
);

-- CreateIndex
CREATE UNIQUE INDEX "schools_code_key" ON "schools"("code");

-- CreateIndex
CREATE INDEX "schools_status_idx" ON "schools"("status");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "school_settings_school_id_key" ON "school_settings"("school_id");

-- CreateIndex
CREATE UNIQUE INDEX "school_settings_school_id_id_key" ON "school_settings"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "school_branding_school_id_key" ON "school_branding"("school_id");

-- CreateIndex
CREATE UNIQUE INDEX "school_branding_school_id_id_key" ON "school_branding"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "school_branches_school_id_id_key" ON "school_branches"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "school_branches_school_id_code_key" ON "school_branches"("school_id", "code");

-- CreateIndex
CREATE INDEX "school_memberships_user_id_idx" ON "school_memberships"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "school_memberships_school_id_id_key" ON "school_memberships"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "school_memberships_school_id_user_id_key" ON "school_memberships"("school_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "school_modules_school_id_id_key" ON "school_modules"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "school_modules_school_id_module_key_key" ON "school_modules"("school_id", "module_key");

-- CreateIndex
CREATE UNIQUE INDEX "number_sequences_school_id_id_key" ON "number_sequences"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "number_sequences_school_id_kind_scope_key_key" ON "number_sequences"("school_id", "kind", "scope_key");

-- CreateIndex
CREATE INDEX "change_log_school_id_seq_idx" ON "change_log"("school_id", "seq");

-- AddForeignKey
ALTER TABLE "schools" ADD CONSTRAINT "schools_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schools" ADD CONSTRAINT "schools_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_branding" ADD CONSTRAINT "school_branding_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_branding" ADD CONSTRAINT "school_branding_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_branches" ADD CONSTRAINT "school_branches_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_branches" ADD CONSTRAINT "school_branches_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_branches" ADD CONSTRAINT "school_branches_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_memberships" ADD CONSTRAINT "school_memberships_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_memberships" ADD CONSTRAINT "school_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_memberships" ADD CONSTRAINT "school_memberships_school_id_branch_id_fkey" FOREIGN KEY ("school_id", "branch_id") REFERENCES "school_branches"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_memberships" ADD CONSTRAINT "school_memberships_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_memberships" ADD CONSTRAINT "school_memberships_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_modules" ADD CONSTRAINT "school_modules_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_modules" ADD CONSTRAINT "school_modules_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "number_sequences" ADD CONSTRAINT "number_sequences_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═══════════════════════════════════════════════════════════════════════════════════════════
-- Hand-written section (Prisma cannot express these). Asserted by backend/tests/db/*.test.js.
-- ═══════════════════════════════════════════════════════════════════════════════════════════

-- ── CHECK constraints ─────────────────────────────────────────────────────────────────────
ALTER TABLE "schools"
  ADD CONSTRAINT "schools_code_format_chk"      CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
  ADD CONSTRAINT "schools_country_chk"          CHECK (country ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "schools_currency_chk"         CHECK (default_currency ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "schools_language_chk"         CHECK (default_language IN ('en', 'so', 'ar')),
  ADD CONSTRAINT "schools_name_chk"             CHECK (length(btrim(name)) > 0),
  ADD CONSTRAINT "schools_version_chk"          CHECK (version >= 1),
  ADD CONSTRAINT "schools_suspension_chk"       CHECK (status <> 'SUSPENDED' OR suspension_reason IS NOT NULL);

ALTER TABLE "users"
  ADD CONSTRAINT "users_email_lower_chk"        CHECK (email = lower(email) AND position('@' in email) > 1),
  ADD CONSTRAINT "users_version_chk"            CHECK (version >= 1);

ALTER TABLE "school_settings"
  ADD CONSTRAINT "school_settings_week_chk"     CHECK (week_starts_on BETWEEN 0 AND 6),
  ADD CONSTRAINT "school_settings_offline_chk"  CHECK (offline_grant_days BETWEEN 1 AND 30),
  ADD CONSTRAINT "school_settings_time_chk"     CHECK (time_format IN ('12h', '24h')),
  ADD CONSTRAINT "school_settings_version_chk"  CHECK (version >= 1);

ALTER TABLE "school_branding"
  ADD CONSTRAINT "school_branding_primary_chk"  CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  ADD CONSTRAINT "school_branding_sidebar_chk"  CHECK (sidebar_color ~ '^#[0-9A-Fa-f]{6}$'),
  ADD CONSTRAINT "school_branding_version_chk"  CHECK (version >= 1);

ALTER TABLE "school_branches"
  ADD CONSTRAINT "school_branches_code_chk"     CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{0,19}$'),
  ADD CONSTRAINT "school_branches_version_chk"  CHECK (version >= 1);

ALTER TABLE "school_memberships"
  ADD CONSTRAINT "school_memberships_version_chk" CHECK (version >= 1);

ALTER TABLE "school_modules"
  ADD CONSTRAINT "school_modules_key_chk"       CHECK (module_key ~ '^[a-z][a-z_]{1,39}$'),
  ADD CONSTRAINT "school_modules_version_chk"   CHECK (version >= 1);

ALTER TABLE "number_sequences"
  ADD CONSTRAINT "number_sequences_next_chk"    CHECK (next_value >= 1),
  ADD CONSTRAINT "number_sequences_kind_chk"    CHECK (kind ~ '^[a-z][a-z_]{1,39}$');

ALTER TABLE "change_log"
  ADD CONSTRAINT "change_log_op_chk"            CHECK (op IN ('UPSERT', 'ARCHIVE', 'DELETE'));

-- ── Partial unique / extra indexes ────────────────────────────────────────────────────────
-- At most one active main branch per school.
CREATE UNIQUE INDEX "school_branches_one_main_idx"
  ON "school_branches" ("school_id") WHERE is_main AND archived_at IS NULL;

-- Gap-free sync pull order (docs/SYNC_STRATEGY.md §4).
CREATE INDEX "change_log_school_txid_seq_idx" ON "change_log" ("school_id", "txid", "seq");

-- ── Tenant context helpers ────────────────────────────────────────────────────────────────
-- Set per transaction by the application: SELECT set_config('app.current_school_id', $1, true).
-- A missing or empty setting yields NULL, so every tenant policy fails closed.
CREATE FUNCTION app_current_school_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.current_school_id', true), '')::uuid $$;

CREATE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid $$;

-- ── Row version + updated_at (all versioned tables) ───────────────────────────────────────
CREATE FUNCTION trg_row_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.version    := OLD.version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ── school_id is immutable on school-owned rows ───────────────────────────────────────────
CREATE FUNCTION trg_school_id_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.school_id IS DISTINCT FROM OLD.school_id THEN
    RAISE EXCEPTION 'school_id cannot be changed on %', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- ── Change feed for offline sync ──────────────────────────────────────────────────────────
CREATE FUNCTION trg_change_log() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rec jsonb;
  operation text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    rec := to_jsonb(OLD);
    operation := 'DELETE';
  ELSE
    rec := to_jsonb(NEW);
    operation := CASE
      WHEN TG_OP = 'UPDATE' AND (rec ->> 'archived_at') IS NOT NULL
           AND (to_jsonb(OLD) ->> 'archived_at') IS NULL THEN 'ARCHIVE'
      ELSE 'UPSERT' END;
  END IF;
  INSERT INTO change_log (school_id, entity_type, entity_id, op, version)
  VALUES ((rec ->> 'school_id')::uuid, TG_TABLE_NAME, (rec ->> 'id')::uuid, operation,
          COALESCE((rec ->> 'version')::int, 1));
  RETURN NULL;
END $$;

CREATE TRIGGER schools_row_version BEFORE UPDATE ON "schools" FOR EACH ROW EXECUTE FUNCTION trg_row_version();
CREATE TRIGGER users_row_version   BEFORE UPDATE ON "users"   FOR EACH ROW EXECUTE FUNCTION trg_row_version();

DO $$
DECLARE t text;
BEGIN
  -- Versioned school-owned tables.
  FOREACH t IN ARRAY ARRAY['school_settings', 'school_branding', 'school_branches', 'school_memberships', 'school_modules'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_row_version()', t || '_row_version', t);
  END LOOP;
  -- school_id immutability on every school-owned table.
  FOREACH t IN ARRAY ARRAY['school_settings', 'school_branding', 'school_branches', 'school_memberships', 'school_modules', 'number_sequences'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_school_id_immutable()', t || '_school_id_immutable', t);
  END LOOP;
  -- Tables whose changes devices will download (Phase 6).
  FOREACH t IN ARRAY ARRAY['school_settings', 'school_branding', 'school_branches', 'school_modules'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_change_log()', t || '_change_log', t);
  END LOOP;
END $$;

-- ── Row-Level Security (defence in depth; FORCE applies it to the table owner too) ───────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['school_settings', 'school_branding', 'school_branches', 'school_memberships', 'school_modules', 'number_sequences', 'change_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
END $$;

-- Before a school is chosen (login, school switcher) a user may read their OWN memberships across schools.
CREATE POLICY member_self_read ON "school_memberships" FOR SELECT
  USING (user_id = app_current_user_id());
