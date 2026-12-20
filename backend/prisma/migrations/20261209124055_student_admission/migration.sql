-- CreateTable
CREATE TABLE "students" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "admission_no" VARCHAR(30) NOT NULL,
    "first_name" VARCHAR(100) NOT NULL,
    "last_name" VARCHAR(100) NOT NULL,
    "other_names" VARCHAR(100),
    "date_of_birth" DATE NOT NULL,
    "gender" VARCHAR(10) NOT NULL,
    "admission_date" DATE NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'ACTIVE',
    "status_changed_at" TIMESTAMPTZ(3),
    "source" VARCHAR(10) NOT NULL DEFAULT 'ONLINE',
    "duplicate_of_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "students_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_contacts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "address" VARCHAR(500),
    "phone" VARCHAR(30),
    "email" VARCHAR(254),
    "previous_school" VARCHAR(200),
    "emergency_name" VARCHAR(150),
    "emergency_phone" VARCHAR(30),
    "emergency_relationship" VARCHAR(40),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "student_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guardians" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "full_name" VARCHAR(150) NOT NULL,
    "phone" VARCHAR(30),
    "email" VARCHAR(254),
    "address" VARCHAR(500),
    "occupation" VARCHAR(100),
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "guardians_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_guardians" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "guardian_id" UUID NOT NULL,
    "relationship" VARCHAR(40) NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "student_guardians_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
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

    CONSTRAINT "student_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "section_id" UUID,
    "entry_type" VARCHAR(16) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "outcome" VARCHAR(16),
    "note" VARCHAR(500),
    "previous_enrollment_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "students_school_id_last_name_first_name_idx" ON "students"("school_id", "last_name", "first_name");

-- CreateIndex
CREATE INDEX "students_school_id_status_idx" ON "students"("school_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "students_school_id_id_key" ON "students"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "student_contacts_school_id_id_key" ON "student_contacts"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "student_contacts_school_id_student_id_key" ON "student_contacts"("school_id", "student_id");

-- CreateIndex
CREATE INDEX "guardians_school_id_full_name_idx" ON "guardians"("school_id", "full_name");

-- CreateIndex
CREATE UNIQUE INDEX "guardians_school_id_id_key" ON "guardians"("school_id", "id");

-- CreateIndex
CREATE INDEX "student_guardians_school_id_guardian_id_idx" ON "student_guardians"("school_id", "guardian_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_guardians_school_id_id_key" ON "student_guardians"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "student_guardians_school_id_student_id_guardian_id_key" ON "student_guardians"("school_id", "student_id", "guardian_id");

-- CreateIndex
CREATE INDEX "student_files_school_id_student_id_idx" ON "student_files"("school_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_files_school_id_id_key" ON "student_files"("school_id", "id");

-- CreateIndex
CREATE INDEX "enrollments_school_id_student_id_idx" ON "enrollments"("school_id", "student_id");

-- CreateIndex
CREATE INDEX "enrollments_school_id_class_id_idx" ON "enrollments"("school_id", "class_id");

-- CreateIndex
CREATE INDEX "enrollments_school_id_academic_year_id_idx" ON "enrollments"("school_id", "academic_year_id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_school_id_id_key" ON "enrollments"("school_id", "id");

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_school_id_duplicate_of_id_fkey" FOREIGN KEY ("school_id", "duplicate_of_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_contacts" ADD CONSTRAINT "student_contacts_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_contacts" ADD CONSTRAINT "student_contacts_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_school_id_guardian_id_fkey" FOREIGN KEY ("school_id", "guardian_id") REFERENCES "guardians"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_files" ADD CONSTRAINT "student_files_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_files" ADD CONSTRAINT "student_files_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_school_id_section_id_fkey" FOREIGN KEY ("school_id", "section_id") REFERENCES "sections"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_school_id_previous_enrollment_id_fkey" FOREIGN KEY ("school_id", "previous_enrollment_id") REFERENCES "enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═══════════════════════════════════════════════════════════════════════════════════════════
-- Phase 8 rules (hand-written): what Prisma cannot express.
-- ═══════════════════════════════════════════════════════════════════════════════════════════

-- ── Value rules ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE "students"
  ADD CONSTRAINT "students_admission_no_chk" CHECK (admission_no ~ '^[A-Za-z0-9][A-Za-z0-9/_.-]{0,29}$'),
  ADD CONSTRAINT "students_names_chk"        CHECK (btrim(first_name) <> '' AND btrim(last_name) <> ''),
  ADD CONSTRAINT "students_gender_chk"       CHECK (gender IN ('FEMALE', 'MALE', 'OTHER')),
  ADD CONSTRAINT "students_status_chk"       CHECK (status IN ('ACTIVE', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED')),
  ADD CONSTRAINT "students_source_chk"       CHECK (source IN ('ONLINE', 'OFFLINE', 'IMPORT')),
  ADD CONSTRAINT "students_dates_chk"        CHECK (date_of_birth < admission_date),
  ADD CONSTRAINT "students_duplicate_chk"    CHECK (duplicate_of_id IS NULL OR duplicate_of_id <> id);

ALTER TABLE "student_contacts"
  ADD CONSTRAINT "student_contacts_phone_chk"  CHECK (phone IS NULL OR phone ~ '^[0-9+()./ -]{5,30}$'),
  ADD CONSTRAINT "student_contacts_ephone_chk" CHECK (emergency_phone IS NULL OR emergency_phone ~ '^[0-9+()./ -]{5,30}$'),
  ADD CONSTRAINT "student_contacts_email_chk"  CHECK (email IS NULL OR email ~ '^[^@[:space:]]+@[^@[:space:]]+$');

ALTER TABLE "guardians"
  ADD CONSTRAINT "guardians_name_chk"  CHECK (btrim(full_name) <> ''),
  ADD CONSTRAINT "guardians_phone_chk" CHECK (phone IS NULL OR phone ~ '^[0-9+()./ -]{5,30}$'),
  ADD CONSTRAINT "guardians_email_chk" CHECK (email IS NULL OR email ~ '^[^@[:space:]]+@[^@[:space:]]+$');

ALTER TABLE "student_guardians"
  ADD CONSTRAINT "student_guardians_rel_chk" CHECK (btrim(relationship) <> '');

ALTER TABLE "student_files"
  ADD CONSTRAINT "student_files_kind_chk"     CHECK (kind IN ('PHOTO', 'DOCUMENT')),
  ADD CONSTRAINT "student_files_category_chk" CHECK (category IN ('PHOTO', 'BIRTH_CERTIFICATE', 'PREVIOUS_REPORT', 'TRANSFER_LETTER', 'MEDICAL', 'OTHER')),
  ADD CONSTRAINT "student_files_pair_chk"     CHECK ((kind = 'PHOTO') = (category = 'PHOTO')),
  ADD CONSTRAINT "student_files_size_chk"     CHECK (size_bytes BETWEEN 1 AND 5242880 AND octet_length(data) = size_bytes),
  ADD CONSTRAINT "student_files_hash_chk"     CHECK (sha256 ~ '^[0-9a-f]{64}$');

ALTER TABLE "enrollments"
  ADD CONSTRAINT "enrollments_entry_chk"   CHECK (entry_type IN ('NEW', 'PROMOTION', 'REPETITION', 'CLASS_TRANSFER', 'TRANSFER_IN')),
  ADD CONSTRAINT "enrollments_outcome_chk" CHECK (outcome IS NULL OR outcome IN ('PROMOTED', 'REPEATED', 'CLASS_TRANSFER', 'TRANSFERRED_OUT', 'WITHDRAWN', 'GRADUATED')),
  ADD CONSTRAINT "enrollments_closed_chk"  CHECK ((end_date IS NULL) = (outcome IS NULL)),
  ADD CONSTRAINT "enrollments_dates_chk"   CHECK (end_date IS NULL OR end_date >= start_date);

-- ── Uniqueness that ignores archived rows ────────────────────────────────────────────────────
-- Admission numbers are never reused, even after archiving.
CREATE UNIQUE INDEX "students_admission_no_uq" ON "students" (school_id, upper(admission_no));
CREATE UNIQUE INDEX "student_guardians_primary_uq" ON "student_guardians" (school_id, student_id) WHERE is_primary;
CREATE UNIQUE INDEX "student_files_photo_uq" ON "student_files" (school_id, student_id) WHERE kind = 'PHOTO' AND archived_at IS NULL;
-- A student has at most one open placement at any time.
CREATE UNIQUE INDEX "enrollments_open_uq" ON "enrollments" (school_id, student_id) WHERE end_date IS NULL;
CREATE INDEX "students_name_search_idx" ON "students" (school_id, lower(last_name), lower(first_name), date_of_birth);

-- ── Standard triggers: version, fixed school ─────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['students', 'student_contacts', 'guardians', 'student_guardians', 'student_files', 'enrollments'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_row_version()', t || '_row_version', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_school_id_immutable()', t || '_school_id_immutable', t);
  END LOOP;
  -- Only the identity roster and placements travel to devices; contacts, guardians and files do not.
  FOREACH t IN ARRAY ARRAY['students', 'enrollments'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_change_log()', t || '_change_log', t);
  END LOOP;
END $$;

-- ── Fixed columns ────────────────────────────────────────────────────────────────────────────
CREATE TRIGGER "students_fixed" BEFORE UPDATE ON "students"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('admission_no', 'source');
CREATE TRIGGER "student_contacts_fixed" BEFORE UPDATE ON "student_contacts"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('student_id');
CREATE TRIGGER "student_guardians_fixed" BEFORE UPDATE ON "student_guardians"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('student_id', 'guardian_id');
-- A stored file's bytes and owner never change; a replacement is a new row.
CREATE TRIGGER "student_files_fixed" BEFORE UPDATE ON "student_files"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('student_id', 'kind', 'category', 'file_name', 'content_type', 'size_bytes', 'sha256', 'data');

-- ── Student rules: no leaving or archiving while placed in a class ───────────────────────────
CREATE FUNCTION trg_student_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ((NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL)
      OR (NEW.status <> 'ACTIVE' AND OLD.status = 'ACTIVE'))
     AND EXISTS (SELECT 1 FROM enrollments e
                  WHERE e.school_id = NEW.school_id AND e.student_id = NEW.id AND e.end_date IS NULL) THEN
    RAISE EXCEPTION 'end the student''s enrollment before withdrawing, transferring, graduating or archiving'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "students_rules" BEFORE UPDATE ON "students"
  FOR EACH ROW EXECUTE FUNCTION trg_student_rules();

-- ── Enrollment rules ─────────────────────────────────────────────────────────────────────────
CREATE FUNCTION trg_enrollment_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  yr academic_years%ROWTYPE;
  cl classes%ROWTYPE;
  sec sections%ROWTYPE;
  st students%ROWTYPE;
  taken int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'enrollment history cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO yr FROM academic_years WHERE school_id = NEW.school_id AND id = NEW.academic_year_id;

  IF TG_OP = 'UPDATE' THEN
    -- Placement, year, class and start never change; the history stays as it was.
    IF NEW.student_id <> OLD.student_id OR NEW.academic_year_id <> OLD.academic_year_id
       OR NEW.class_id <> OLD.class_id OR NEW.entry_type <> OLD.entry_type
       OR NEW.start_date <> OLD.start_date
       OR NEW.previous_enrollment_id IS DISTINCT FROM OLD.previous_enrollment_id THEN
      RAISE EXCEPTION 'an enrollment''s student, year, class and start cannot be changed'
        USING ERRCODE = 'check_violation';
    END IF;
    -- A finished enrollment is frozen.
    IF OLD.end_date IS NOT NULL
       AND (to_jsonb(NEW) - 'version' - 'updated_at' - 'updated_by') IS DISTINCT FROM (to_jsonb(OLD) - 'version' - 'updated_at' - 'updated_by') THEN
      RAISE EXCEPTION 'a finished enrollment cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
    -- In a closed year the only permitted change is ending an open enrollment (year-end promotion).
    IF yr.status = 'CLOSED' AND NOT (OLD.end_date IS NULL AND NEW.end_date IS NOT NULL
                                     AND NEW.section_id IS NOT DISTINCT FROM OLD.section_id) THEN
      RAISE EXCEPTION 'the academic year is closed; its records can no longer change' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF yr.status = 'CLOSED' THEN
      RAISE EXCEPTION 'the academic year is closed; its records can no longer change' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO st FROM students WHERE school_id = NEW.school_id AND id = NEW.student_id;
    IF st.archived_at IS NOT NULL OR st.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'only an active student can be enrolled' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.end_date IS NOT NULL THEN
      RAISE EXCEPTION 'a new enrollment starts open' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.start_date < yr.start_date OR NEW.start_date > yr.end_date THEN
      RAISE EXCEPTION 'the start date must lie inside the academic year (% to %)', yr.start_date, yr.end_date
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.previous_enrollment_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM enrollments p WHERE p.school_id = NEW.school_id AND p.id = NEW.previous_enrollment_id
            AND p.student_id = NEW.student_id AND p.end_date IS NOT NULL) THEN
      RAISE EXCEPTION 'the previous enrollment must belong to the same student and be finished'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Only places that exist: the class belongs to the year, the section to the class.
  SELECT * INTO cl FROM classes WHERE school_id = NEW.school_id AND id = NEW.class_id;
  IF cl.academic_year_id <> NEW.academic_year_id THEN
    RAISE EXCEPTION 'the class does not belong to this academic year' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND (cl.archived_at IS NOT NULL OR cl.status <> 'ACTIVE') THEN
    RAISE EXCEPTION 'the class is not active' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.section_id IS NOT NULL THEN
    SELECT * INTO sec FROM sections WHERE school_id = NEW.school_id AND id = NEW.section_id;
    IF sec.class_id <> NEW.class_id THEN
      RAISE EXCEPTION 'the section does not belong to this class' USING ERRCODE = 'check_violation';
    END IF;
    IF sec.archived_at IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.section_id IS DISTINCT FROM OLD.section_id) THEN
      RAISE EXCEPTION 'the section is archived' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Capacity: serialised per class so two registrars cannot both take the last place.
  IF NEW.end_date IS NULL AND (TG_OP = 'INSERT' OR NEW.section_id IS DISTINCT FROM OLD.section_id) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.class_id::text, 8));
    IF cl.capacity IS NOT NULL AND TG_OP = 'INSERT' THEN
      SELECT count(*) INTO taken FROM enrollments
       WHERE school_id = NEW.school_id AND class_id = NEW.class_id AND end_date IS NULL;
      IF taken >= cl.capacity THEN
        RAISE EXCEPTION 'the class is full (capacity %)', cl.capacity USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW.section_id IS NOT NULL AND sec.capacity IS NOT NULL THEN
      SELECT count(*) INTO taken FROM enrollments
       WHERE school_id = NEW.school_id AND section_id = NEW.section_id AND end_date IS NULL AND id <> NEW.id;
      IF taken >= sec.capacity THEN
        RAISE EXCEPTION 'the section is full (capacity %)', sec.capacity USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "enrollments_rules" BEFORE INSERT OR UPDATE OR DELETE ON "enrollments"
  FOR EACH ROW EXECUTE FUNCTION trg_enrollment_rules();

-- ── A class or section that still has students cannot be archived ────────────────────────────
CREATE FUNCTION trg_placed_students_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL AND EXISTS (
       SELECT 1 FROM enrollments e
        WHERE e.school_id = NEW.school_id AND e.end_date IS NULL
          AND (CASE WHEN TG_TABLE_NAME = 'classes' THEN e.class_id ELSE e.section_id END) = NEW.id) THEN
    RAISE EXCEPTION 'move or finish the enrollments of its students before archiving'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "classes_placed_guard" BEFORE UPDATE ON "classes"
  FOR EACH ROW EXECUTE FUNCTION trg_placed_students_guard();
CREATE TRIGGER "sections_placed_guard" BEFORE UPDATE ON "sections"
  FOR EACH ROW EXECUTE FUNCTION trg_placed_students_guard();

-- ── Forced row-level security ────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['students', 'student_contacts', 'guardians', 'student_guardians', 'student_files', 'enrollments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
END $$;
