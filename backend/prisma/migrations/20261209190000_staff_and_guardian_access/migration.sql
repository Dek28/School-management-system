-- Phase 9: departments, staff and their records, guardian accounts and verification.

-- AlterTable
ALTER TABLE "guardians" ADD COLUMN     "language" VARCHAR(10),
ADD COLUMN     "membership_id" UUID,
ADD COLUMN     "notify_attendance" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notify_fees" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notify_results" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "preferred_channel" VARCHAR(10) NOT NULL DEFAULT 'SMS';

-- AlterTable
ALTER TABLE "student_guardians" ADD COLUMN     "is_emergency_contact" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "verified_at" TIMESTAMPTZ(3),
ADD COLUMN     "verified_by" UUID;

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_members" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "employee_no" VARCHAR(30) NOT NULL,
    "first_name" VARCHAR(100) NOT NULL,
    "last_name" VARCHAR(100) NOT NULL,
    "other_names" VARCHAR(100),
    "gender" VARCHAR(10) NOT NULL,
    "date_of_birth" DATE,
    "category" VARCHAR(16) NOT NULL,
    "job_title" VARCHAR(100),
    "specialization" VARCHAR(200),
    "department_id" UUID,
    "employment_date" DATE NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'ACTIVE',
    "status_changed_at" TIMESTAMPTZ(3),
    "membership_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "staff_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_contacts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "address" VARCHAR(500),
    "phone" VARCHAR(30),
    "email" VARCHAR(254),
    "emergency_name" VARCHAR(150),
    "emergency_phone" VARCHAR(30),
    "emergency_relationship" VARCHAR(40),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "staff_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_qualifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "institution" VARCHAR(150),
    "year_awarded" INTEGER,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "staff_qualifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_employments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "position" VARCHAR(100) NOT NULL,
    "department_id" UUID,
    "contract_type" VARCHAR(12) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "note" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "staff_employments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "category" VARCHAR(30) NOT NULL,
    "file_name" VARCHAR(200) NOT NULL,
    "content_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "data" BYTEA NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "staff_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "departments_school_id_id_key" ON "departments"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "departments_school_id_code_key" ON "departments"("school_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "departments_school_id_name_key" ON "departments"("school_id", "name");

-- CreateIndex
CREATE INDEX "staff_members_school_id_last_name_first_name_idx" ON "staff_members"("school_id", "last_name", "first_name");

-- CreateIndex
CREATE UNIQUE INDEX "staff_members_school_id_id_key" ON "staff_members"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_members_school_id_membership_id_key" ON "staff_members"("school_id", "membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_contacts_school_id_id_key" ON "staff_contacts"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_contacts_school_id_staff_id_key" ON "staff_contacts"("school_id", "staff_id");

-- CreateIndex
CREATE INDEX "staff_qualifications_school_id_staff_id_idx" ON "staff_qualifications"("school_id", "staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_qualifications_school_id_id_key" ON "staff_qualifications"("school_id", "id");

-- CreateIndex
CREATE INDEX "staff_employments_school_id_staff_id_idx" ON "staff_employments"("school_id", "staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_employments_school_id_id_key" ON "staff_employments"("school_id", "id");

-- CreateIndex
CREATE INDEX "staff_files_school_id_staff_id_idx" ON "staff_files"("school_id", "staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_files_school_id_id_key" ON "staff_files"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "guardians_school_id_membership_id_key" ON "guardians"("school_id", "membership_id");

-- AddForeignKey
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_school_id_membership_id_fkey" FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_members" ADD CONSTRAINT "staff_members_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_members" ADD CONSTRAINT "staff_members_school_id_department_id_fkey" FOREIGN KEY ("school_id", "department_id") REFERENCES "departments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_members" ADD CONSTRAINT "staff_members_school_id_membership_id_fkey" FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_contacts" ADD CONSTRAINT "staff_contacts_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_contacts" ADD CONSTRAINT "staff_contacts_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_qualifications" ADD CONSTRAINT "staff_qualifications_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_qualifications" ADD CONSTRAINT "staff_qualifications_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_employments" ADD CONSTRAINT "staff_employments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_employments" ADD CONSTRAINT "staff_employments_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_employments" ADD CONSTRAINT "staff_employments_school_id_department_id_fkey" FOREIGN KEY ("school_id", "department_id") REFERENCES "departments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_files" ADD CONSTRAINT "staff_files_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_files" ADD CONSTRAINT "staff_files_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Value rules ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE "departments"
  ADD CONSTRAINT "departments_code_chk" CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,19}$'),
  ADD CONSTRAINT "departments_name_chk" CHECK (btrim(name) <> '');

ALTER TABLE "staff_members"
  ADD CONSTRAINT "staff_members_no_chk"       CHECK (employee_no ~ '^[A-Za-z0-9][A-Za-z0-9/_.-]{0,29}$'),
  ADD CONSTRAINT "staff_members_names_chk"    CHECK (btrim(first_name) <> '' AND btrim(last_name) <> ''),
  ADD CONSTRAINT "staff_members_gender_chk"   CHECK (gender IN ('FEMALE', 'MALE', 'OTHER')),
  ADD CONSTRAINT "staff_members_category_chk" CHECK (category IN ('TEACHER', 'ACADEMIC', 'ADMINISTRATIVE', 'FINANCE', 'SUPPORT')),
  ADD CONSTRAINT "staff_members_status_chk"   CHECK (status IN ('ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'RESIGNED', 'TERMINATED', 'RETIRED')),
  ADD CONSTRAINT "staff_members_dates_chk"    CHECK (date_of_birth IS NULL OR date_of_birth < employment_date);

ALTER TABLE "staff_contacts"
  ADD CONSTRAINT "staff_contacts_phone_chk"  CHECK (phone IS NULL OR phone ~ '^[0-9+()./ -]{5,30}$'),
  ADD CONSTRAINT "staff_contacts_ephone_chk" CHECK (emergency_phone IS NULL OR emergency_phone ~ '^[0-9+()./ -]{5,30}$'),
  ADD CONSTRAINT "staff_contacts_email_chk"  CHECK (email IS NULL OR email ~ '^[^@[:space:]]+@[^@[:space:]]+$');

ALTER TABLE "staff_qualifications"
  ADD CONSTRAINT "staff_qualifications_title_chk" CHECK (btrim(title) <> ''),
  ADD CONSTRAINT "staff_qualifications_year_chk"  CHECK (year_awarded IS NULL OR year_awarded BETWEEN 1900 AND 2100);

ALTER TABLE "staff_employments"
  ADD CONSTRAINT "staff_employments_position_chk" CHECK (btrim(position) <> ''),
  ADD CONSTRAINT "staff_employments_contract_chk" CHECK (contract_type IN ('PERMANENT', 'CONTRACT', 'PART_TIME', 'VOLUNTEER')),
  ADD CONSTRAINT "staff_employments_dates_chk"    CHECK (end_date IS NULL OR end_date >= start_date);

ALTER TABLE "staff_files"
  ADD CONSTRAINT "staff_files_kind_chk"     CHECK (kind IN ('PHOTO', 'DOCUMENT')),
  ADD CONSTRAINT "staff_files_category_chk" CHECK (category IN ('PHOTO', 'CONTRACT', 'CERTIFICATE', 'IDENTITY', 'CV', 'OTHER')),
  ADD CONSTRAINT "staff_files_pair_chk"     CHECK ((kind = 'PHOTO') = (category = 'PHOTO')),
  ADD CONSTRAINT "staff_files_size_chk"     CHECK (size_bytes BETWEEN 1 AND 5242880 AND octet_length(data) = size_bytes),
  ADD CONSTRAINT "staff_files_hash_chk"     CHECK (sha256 ~ '^[0-9a-f]{64}$');

ALTER TABLE "guardians"
  ADD CONSTRAINT "guardians_channel_chk" CHECK (preferred_channel IN ('SMS', 'EMAIL', 'PHONE', 'NONE'));

-- ── Uniqueness ───────────────────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX "staff_members_employee_no_uq" ON "staff_members" (school_id, upper(employee_no));
CREATE UNIQUE INDEX "staff_employments_open_uq" ON "staff_employments" (school_id, staff_id) WHERE end_date IS NULL;
CREATE UNIQUE INDEX "staff_files_photo_uq" ON "staff_files" (school_id, staff_id) WHERE kind = 'PHOTO' AND archived_at IS NULL;
CREATE INDEX "student_guardians_verified_idx" ON "student_guardians" (school_id, guardian_id) WHERE verified_at IS NOT NULL;

-- ── Standard triggers: version, fixed school ─────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['departments', 'staff_members', 'staff_contacts', 'staff_qualifications', 'staff_employments', 'staff_files'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_row_version()', t || '_row_version', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_school_id_immutable()', t || '_school_id_immutable', t);
  END LOOP;
END $$;

-- ── Fixed columns ────────────────────────────────────────────────────────────────────────────
CREATE TRIGGER "staff_members_fixed" BEFORE UPDATE ON "staff_members"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('employee_no');
CREATE TRIGGER "staff_contacts_fixed" BEFORE UPDATE ON "staff_contacts"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('staff_id');
CREATE TRIGGER "staff_qualifications_fixed" BEFORE UPDATE ON "staff_qualifications"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('staff_id');
CREATE TRIGGER "staff_files_fixed" BEFORE UPDATE ON "staff_files"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('staff_id', 'kind', 'category', 'file_name', 'content_type', 'size_bytes', 'sha256', 'data');

-- ── Employment history is append-only: a record can only be closed ───────────────────────────
CREATE FUNCTION trg_staff_employment_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Employment records cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.end_date IS NOT NULL THEN
    RAISE EXCEPTION 'A closed employment record cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.staff_id <> OLD.staff_id OR NEW.position <> OLD.position
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.contract_type <> OLD.contract_type OR NEW.start_date <> OLD.start_date THEN
    RAISE EXCEPTION 'An employment record can only be closed, not rewritten' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "staff_employments_rules" BEFORE UPDATE OR DELETE ON "staff_employments"
  FOR EACH ROW EXECUTE FUNCTION trg_staff_employment_rules();

-- ── Forced row-level security ────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['departments', 'staff_members', 'staff_contacts', 'staff_qualifications', 'staff_employments', 'staff_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
END $$;
