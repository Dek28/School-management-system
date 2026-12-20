-- CreateTable
CREATE TABLE "academic_years" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'PLANNED',
    "closed_at" TIMESTAMPTZ(3),
    "closed_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "academic_years_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "terms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "kind" VARCHAR(12) NOT NULL DEFAULT 'TERM',
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "education_levels" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "education_levels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grade_levels" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "education_level_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "sequence" INTEGER NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "grade_levels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classrooms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "classrooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subjects" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "grade_level_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "capacity" INTEGER,
    "status" VARCHAR(10) NOT NULL DEFAULT 'ACTIVE',
    "class_teacher_id" UUID,
    "classroom_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "classes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "capacity" INTEGER,
    "classroom_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grade_level_subjects" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "grade_level_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "is_compulsory" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "grade_level_subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_subjects" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "is_compulsory" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "class_subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teacher_assignments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "class_subject_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "teacher_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "academic_years_school_id_id_key" ON "academic_years"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "academic_years_school_id_name_key" ON "academic_years"("school_id", "name");

-- CreateIndex
CREATE INDEX "terms_school_id_academic_year_id_idx" ON "terms"("school_id", "academic_year_id");

-- CreateIndex
CREATE UNIQUE INDEX "terms_school_id_id_key" ON "terms"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "education_levels_school_id_id_key" ON "education_levels"("school_id", "id");

-- CreateIndex
CREATE INDEX "grade_levels_school_id_education_level_id_idx" ON "grade_levels"("school_id", "education_level_id");

-- CreateIndex
CREATE UNIQUE INDEX "grade_levels_school_id_id_key" ON "grade_levels"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "classrooms_school_id_id_key" ON "classrooms"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "subjects_school_id_id_key" ON "subjects"("school_id", "id");

-- CreateIndex
CREATE INDEX "classes_school_id_academic_year_id_idx" ON "classes"("school_id", "academic_year_id");

-- CreateIndex
CREATE INDEX "classes_school_id_grade_level_id_idx" ON "classes"("school_id", "grade_level_id");

-- CreateIndex
CREATE UNIQUE INDEX "classes_school_id_id_key" ON "classes"("school_id", "id");

-- CreateIndex
CREATE INDEX "sections_school_id_class_id_idx" ON "sections"("school_id", "class_id");

-- CreateIndex
CREATE UNIQUE INDEX "sections_school_id_id_key" ON "sections"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "grade_level_subjects_school_id_id_key" ON "grade_level_subjects"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "grade_level_subjects_school_id_grade_level_id_subject_id_key" ON "grade_level_subjects"("school_id", "grade_level_id", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "class_subjects_school_id_id_key" ON "class_subjects"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "class_subjects_school_id_class_id_subject_id_key" ON "class_subjects"("school_id", "class_id", "subject_id");

-- CreateIndex
CREATE INDEX "teacher_assignments_school_id_membership_id_idx" ON "teacher_assignments"("school_id", "membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_assignments_school_id_id_key" ON "teacher_assignments"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_assignments_school_id_class_subject_id_membership_i_key" ON "teacher_assignments"("school_id", "class_subject_id", "membership_id");

-- AddForeignKey
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "terms" ADD CONSTRAINT "terms_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "terms" ADD CONSTRAINT "terms_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "education_levels" ADD CONSTRAINT "education_levels_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grade_levels" ADD CONSTRAINT "grade_levels_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grade_levels" ADD CONSTRAINT "grade_levels_school_id_education_level_id_fkey" FOREIGN KEY ("school_id", "education_level_id") REFERENCES "education_levels"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classrooms" ADD CONSTRAINT "classrooms_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_school_id_grade_level_id_fkey" FOREIGN KEY ("school_id", "grade_level_id") REFERENCES "grade_levels"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_school_id_class_teacher_id_fkey" FOREIGN KEY ("school_id", "class_teacher_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_school_id_classroom_id_fkey" FOREIGN KEY ("school_id", "classroom_id") REFERENCES "classrooms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sections" ADD CONSTRAINT "sections_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sections" ADD CONSTRAINT "sections_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sections" ADD CONSTRAINT "sections_school_id_classroom_id_fkey" FOREIGN KEY ("school_id", "classroom_id") REFERENCES "classrooms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grade_level_subjects" ADD CONSTRAINT "grade_level_subjects_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grade_level_subjects" ADD CONSTRAINT "grade_level_subjects_school_id_grade_level_id_fkey" FOREIGN KEY ("school_id", "grade_level_id") REFERENCES "grade_levels"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grade_level_subjects" ADD CONSTRAINT "grade_level_subjects_school_id_subject_id_fkey" FOREIGN KEY ("school_id", "subject_id") REFERENCES "subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_school_id_subject_id_fkey" FOREIGN KEY ("school_id", "subject_id") REFERENCES "subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_school_id_class_subject_id_fkey" FOREIGN KEY ("school_id", "class_subject_id") REFERENCES "class_subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_school_id_membership_id_fkey" FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ══ Hand-written rules (Prisma cannot express these) ═════════════════════════════════════════

-- ── Value checks ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE "academic_years"
  ADD CONSTRAINT "academic_years_status_chk" CHECK (status IN ('PLANNED', 'ACTIVE', 'CLOSED')),
  ADD CONSTRAINT "academic_years_dates_chk"  CHECK (end_date > start_date),
  ADD CONSTRAINT "academic_years_name_chk"   CHECK (length(btrim(name)) > 0),
  ADD CONSTRAINT "academic_years_closed_chk" CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL));
ALTER TABLE "terms"
  ADD CONSTRAINT "terms_kind_chk"     CHECK (kind IN ('TERM', 'SEMESTER', 'EXAM_PERIOD', 'HOLIDAY')),
  ADD CONSTRAINT "terms_dates_chk"    CHECK (end_date >= start_date),
  ADD CONSTRAINT "terms_sequence_chk" CHECK (sequence >= 1),
  ADD CONSTRAINT "terms_name_chk"     CHECK (length(btrim(name)) > 0);
ALTER TABLE "education_levels"
  ADD CONSTRAINT "education_levels_name_chk"     CHECK (length(btrim(name)) > 0),
  ADD CONSTRAINT "education_levels_sequence_chk" CHECK (sequence >= 1);
ALTER TABLE "grade_levels"
  ADD CONSTRAINT "grade_levels_text_chk"     CHECK (length(btrim(code)) > 0 AND length(btrim(name)) > 0),
  ADD CONSTRAINT "grade_levels_sequence_chk" CHECK (sequence >= 1);
ALTER TABLE "classrooms"
  ADD CONSTRAINT "classrooms_text_chk"     CHECK (length(btrim(code)) > 0 AND length(btrim(name)) > 0),
  ADD CONSTRAINT "classrooms_capacity_chk" CHECK (capacity > 0);
ALTER TABLE "subjects"
  ADD CONSTRAINT "subjects_text_chk" CHECK (length(btrim(code)) > 0 AND length(btrim(name)) > 0);
ALTER TABLE "classes"
  ADD CONSTRAINT "classes_status_chk"   CHECK (status IN ('ACTIVE', 'INACTIVE')),
  ADD CONSTRAINT "classes_name_chk"     CHECK (length(btrim(name)) > 0),
  ADD CONSTRAINT "classes_capacity_chk" CHECK (capacity IS NULL OR capacity > 0);
ALTER TABLE "sections"
  ADD CONSTRAINT "sections_name_chk"     CHECK (length(btrim(name)) > 0),
  ADD CONSTRAINT "sections_capacity_chk" CHECK (capacity IS NULL OR capacity > 0);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['academic_years', 'terms', 'education_levels', 'grade_levels', 'classrooms',
    'subjects', 'classes', 'sections', 'grade_level_subjects', 'class_subjects', 'teacher_assignments'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (version >= 1)', t, t || '_version_chk');
  END LOOP;
END $$;

-- ── Uniqueness that ignores archived rows and letter case ────────────────────────────────────
CREATE UNIQUE INDEX "academic_years_one_active_uq" ON "academic_years" (school_id) WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX "terms_name_uq" ON "terms" (school_id, academic_year_id, kind, lower(btrim(name))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX "education_levels_name_uq" ON "education_levels" (school_id, lower(btrim(name))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX "grade_levels_code_uq" ON "grade_levels" (school_id, upper(btrim(code))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX "classrooms_code_uq" ON "classrooms" (school_id, upper(btrim(code))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX "subjects_code_uq" ON "subjects" (school_id, upper(btrim(code))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX "classes_identity_uq" ON "classes" (school_id, academic_year_id, grade_level_id, lower(btrim(name))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX "sections_name_uq" ON "sections" (school_id, class_id, lower(btrim(name))) WHERE archived_at IS NULL;

-- ── Standard triggers: version, fixed school, change feed ────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['academic_years', 'terms', 'education_levels', 'grade_levels', 'classrooms',
    'subjects', 'classes', 'sections', 'grade_level_subjects', 'class_subjects', 'teacher_assignments'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_row_version()', t || '_row_version', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_school_id_immutable()', t || '_school_id_immutable', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_change_log()', t || '_change_log', t);
  END LOOP;
END $$;

-- ── Columns that define a row's place in the structure never change ──────────────────────────
CREATE FUNCTION trg_fixed_columns() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE col text;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    IF (to_jsonb(NEW) ->> col) IS DISTINCT FROM (to_jsonb(OLD) ->> col) THEN
      RAISE EXCEPTION '%.% cannot be changed', TG_TABLE_NAME, col USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER terms_fixed BEFORE UPDATE ON "terms" FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('academic_year_id');
CREATE TRIGGER grade_levels_fixed BEFORE UPDATE ON "grade_levels" FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('education_level_id');
CREATE TRIGGER classes_fixed BEFORE UPDATE ON "classes" FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('academic_year_id', 'grade_level_id');
CREATE TRIGGER sections_fixed BEFORE UPDATE ON "sections" FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('class_id');
CREATE TRIGGER grade_level_subjects_fixed BEFORE UPDATE ON "grade_level_subjects" FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('grade_level_id', 'subject_id');
CREATE TRIGGER class_subjects_fixed BEFORE UPDATE ON "class_subjects" FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('class_id', 'subject_id');
CREATE TRIGGER teacher_assignments_fixed BEFORE UPDATE ON "teacher_assignments" FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('class_subject_id', 'membership_id');

-- ── Academic years: no overlaps, ordered life cycle, frozen once closed ──────────────────────
CREATE FUNCTION trg_academic_year_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Serialise concurrent changes of one school's years so two overlapping years cannot both pass.
  PERFORM pg_advisory_xact_lock(hashtext('academic_years:' || NEW.school_id::text));

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PLANNED' THEN
      RAISE EXCEPTION 'a new academic year starts as PLANNED' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF OLD.status = 'CLOSED' THEN
      RAISE EXCEPTION 'a closed academic year cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
         (OLD.status = 'PLANNED' AND NEW.status = 'ACTIVE') OR
         (OLD.status = 'ACTIVE' AND NEW.status = 'CLOSED')) THEN
      RAISE EXCEPTION 'academic year cannot go from % to %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW.start_date, NEW.end_date) IS DISTINCT FROM (OLD.start_date, OLD.end_date) AND EXISTS (
         SELECT 1 FROM terms t
          WHERE t.school_id = NEW.school_id AND t.academic_year_id = NEW.id AND t.archived_at IS NULL
            AND (t.start_date < NEW.start_date OR t.end_date > NEW.end_date)) THEN
      RAISE EXCEPTION 'new dates would leave a term outside the academic year'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF EXISTS (
       SELECT 1 FROM academic_years o
        WHERE o.school_id = NEW.school_id AND o.id <> NEW.id
          AND daterange(o.start_date, o.end_date, '[]') && daterange(NEW.start_date, NEW.end_date, '[]')) THEN
    RAISE EXCEPTION 'academic years of one school cannot overlap' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER academic_years_rules BEFORE INSERT OR UPDATE ON "academic_years"
  FOR EACH ROW EXECUTE FUNCTION trg_academic_year_rules();

-- ── Terms, semesters, exam periods and holidays ──────────────────────────────────────────────
CREATE FUNCTION trg_term_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE y record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('terms:' || NEW.academic_year_id::text));
  SELECT start_date, end_date INTO y FROM academic_years
   WHERE school_id = NEW.school_id AND id = NEW.academic_year_id;
  IF NEW.start_date < y.start_date OR NEW.end_date > y.end_date THEN
    RAISE EXCEPTION 'a period must lie inside its academic year (% to %)', y.start_date, y.end_date
      USING ERRCODE = 'check_violation';
  END IF;
  -- Terms cannot overlap each other, nor can semesters; exam periods and holidays may overlap.
  IF NEW.archived_at IS NULL AND NEW.kind IN ('TERM', 'SEMESTER') AND EXISTS (
       SELECT 1 FROM terms o
        WHERE o.school_id = NEW.school_id AND o.academic_year_id = NEW.academic_year_id
          AND o.id <> NEW.id AND o.kind = NEW.kind AND o.archived_at IS NULL
          AND daterange(o.start_date, o.end_date, '[]') && daterange(NEW.start_date, NEW.end_date, '[]')) THEN
    RAISE EXCEPTION 'two % periods of one academic year cannot overlap', lower(NEW.kind)
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER terms_rules BEFORE INSERT OR UPDATE ON "terms"
  FOR EACH ROW EXECUTE FUNCTION trg_term_rules();

-- ── Classes and sections: sizes must fit the room ────────────────────────────────────────────
CREATE FUNCTION trg_class_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE room int;
BEGIN
  IF NEW.classroom_id IS NOT NULL AND NEW.capacity IS NOT NULL THEN
    SELECT capacity INTO room FROM classrooms WHERE school_id = NEW.school_id AND id = NEW.classroom_id;
    IF NEW.capacity > room THEN
      RAISE EXCEPTION 'class capacity % exceeds the classroom capacity %', NEW.capacity, room
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER classes_rules BEFORE INSERT OR UPDATE ON "classes"
  FOR EACH ROW EXECUTE FUNCTION trg_class_rules();

CREATE FUNCTION trg_section_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE room int; cls int;
BEGIN
  IF NEW.capacity IS NOT NULL THEN
    SELECT capacity INTO cls FROM classes WHERE school_id = NEW.school_id AND id = NEW.class_id;
    IF cls IS NOT NULL AND NEW.capacity > cls THEN
      RAISE EXCEPTION 'section capacity % exceeds the class capacity %', NEW.capacity, cls
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.classroom_id IS NOT NULL THEN
      SELECT capacity INTO room FROM classrooms WHERE school_id = NEW.school_id AND id = NEW.classroom_id;
      IF NEW.capacity > room THEN
        RAISE EXCEPTION 'section capacity % exceeds the classroom capacity %', NEW.capacity, room
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sections_rules BEFORE INSERT OR UPDATE ON "sections"
  FOR EACH ROW EXECUTE FUNCTION trg_section_rules();

-- A classroom cannot shrink below a class or section already placed in it.
CREATE FUNCTION trg_classroom_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.capacity < OLD.capacity AND (
       EXISTS (SELECT 1 FROM classes c WHERE c.school_id = NEW.school_id AND c.classroom_id = NEW.id
                  AND c.archived_at IS NULL AND c.capacity > NEW.capacity) OR
       EXISTS (SELECT 1 FROM sections s WHERE s.school_id = NEW.school_id AND s.classroom_id = NEW.id
                  AND s.archived_at IS NULL AND s.capacity > NEW.capacity)) THEN
    RAISE EXCEPTION 'classroom capacity is below a class or section placed in it'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER classrooms_rules BEFORE UPDATE ON "classrooms"
  FOR EACH ROW EXECUTE FUNCTION trg_classroom_rules();

-- ── A closed academic year freezes everything that belongs to it ─────────────────────────────
CREATE FUNCTION trg_guard_closed_year() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; y uuid; s text;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  IF TG_TABLE_NAME IN ('terms', 'classes') THEN
    y := r.academic_year_id;
  ELSIF TG_TABLE_NAME IN ('sections', 'class_subjects') THEN
    SELECT c.academic_year_id INTO y FROM classes c WHERE c.school_id = r.school_id AND c.id = r.class_id;
  ELSE
    SELECT c.academic_year_id INTO y
      FROM class_subjects cs JOIN classes c ON c.school_id = cs.school_id AND c.id = cs.class_id
     WHERE cs.school_id = r.school_id AND cs.id = r.class_subject_id;
  END IF;
  SELECT status INTO s FROM academic_years WHERE school_id = r.school_id AND id = y;
  IF s = 'CLOSED' THEN
    RAISE EXCEPTION 'the academic year is closed; its records can no longer change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN r;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['terms', 'classes', 'sections', 'class_subjects', 'teacher_assignments'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_guard_closed_year()', t || '_closed_year', t);
  END LOOP;
END $$;

-- ── Forced row-level security: another school's rows are invisible and cannot be written ─────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['academic_years', 'terms', 'education_levels', 'grade_levels', 'classrooms',
    'subjects', 'classes', 'sections', 'grade_level_subjects', 'class_subjects', 'teacher_assignments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
END $$;
