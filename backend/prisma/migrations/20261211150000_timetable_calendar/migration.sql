-- CreateTable
CREATE TABLE "timetable_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "working_days" SMALLINT[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "timetable_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timetable_periods" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "kind" VARCHAR(6) NOT NULL DEFAULT 'LESSON',
    "start_time" VARCHAR(5) NOT NULL,
    "end_time" VARCHAR(5) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "timetable_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timetable_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "section_id" UUID,
    "day" SMALLINT NOT NULL,
    "period_id" UUID NOT NULL,
    "class_subject_id" UUID NOT NULL,
    "teacher_id" UUID,
    "classroom_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "timetable_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timetable_substitutions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "substitute_id" UUID NOT NULL,
    "classroom_id" UUID,
    "note" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "timetable_substitutions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "type" VARCHAR(16) NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "description" VARCHAR(1000),
    "location" VARCHAR(150),
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "start_time" VARCHAR(5),
    "end_time" VARCHAR(5),
    "audience" VARCHAR(8) NOT NULL DEFAULT 'EVERYONE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "calendar_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "timetable_settings_school_id_key" ON "timetable_settings"("school_id");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_settings_school_id_id_key" ON "timetable_settings"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_periods_school_id_id_key" ON "timetable_periods"("school_id", "id");

-- CreateIndex
CREATE INDEX "timetable_entries_school_id_class_id_idx" ON "timetable_entries"("school_id", "class_id");

-- CreateIndex
CREATE INDEX "timetable_entries_school_id_teacher_id_idx" ON "timetable_entries"("school_id", "teacher_id");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_entries_school_id_id_key" ON "timetable_entries"("school_id", "id");

-- CreateIndex
CREATE INDEX "timetable_substitutions_school_id_date_idx" ON "timetable_substitutions"("school_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_substitutions_school_id_id_key" ON "timetable_substitutions"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_substitutions_school_id_entry_id_date_key" ON "timetable_substitutions"("school_id", "entry_id", "date");

-- CreateIndex
CREATE INDEX "calendar_events_school_id_start_date_idx" ON "calendar_events"("school_id", "start_date");

-- CreateIndex
CREATE UNIQUE INDEX "calendar_events_school_id_id_key" ON "calendar_events"("school_id", "id");

-- AddForeignKey
ALTER TABLE "timetable_settings" ADD CONSTRAINT "timetable_settings_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_periods" ADD CONSTRAINT "timetable_periods_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_school_id_section_id_fkey" FOREIGN KEY ("school_id", "section_id") REFERENCES "sections"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_school_id_period_id_fkey" FOREIGN KEY ("school_id", "period_id") REFERENCES "timetable_periods"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_school_id_class_subject_id_fkey" FOREIGN KEY ("school_id", "class_subject_id") REFERENCES "class_subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_school_id_teacher_id_fkey" FOREIGN KEY ("school_id", "teacher_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_school_id_classroom_id_fkey" FOREIGN KEY ("school_id", "classroom_id") REFERENCES "classrooms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_school_id_entry_id_fkey" FOREIGN KEY ("school_id", "entry_id") REFERENCES "timetable_entries"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_school_id_substitute_id_fkey" FOREIGN KEY ("school_id", "substitute_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_school_id_classroom_id_fkey" FOREIGN KEY ("school_id", "classroom_id") REFERENCES "classrooms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Value rules ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE "timetable_settings"
  ALTER COLUMN "working_days" SET NOT NULL,
  ADD CONSTRAINT "timetable_settings_days_chk"
    CHECK (cardinality(working_days) BETWEEN 1 AND 7 AND working_days <@ ARRAY[0,1,2,3,4,5,6]::smallint[]);

ALTER TABLE "timetable_periods"
  ADD CONSTRAINT "timetable_periods_kind_chk"  CHECK (kind IN ('LESSON', 'BREAK')),
  ADD CONSTRAINT "timetable_periods_start_chk" CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "timetable_periods_end_chk"   CHECK (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "timetable_periods_order_chk" CHECK (end_time > start_time);

ALTER TABLE "timetable_entries"
  ADD CONSTRAINT "timetable_entries_day_chk" CHECK (day BETWEEN 0 AND 6);

ALTER TABLE "calendar_events"
  ADD CONSTRAINT "calendar_events_type_chk"
    CHECK (type IN ('ACADEMIC', 'HOLIDAY', 'EXAM', 'PARENT_MEETING', 'SCHOOL_MEETING', 'SPECIAL')),
  ADD CONSTRAINT "calendar_events_audience_chk" CHECK (audience IN ('EVERYONE', 'STAFF')),
  ADD CONSTRAINT "calendar_events_dates_chk"    CHECK (end_date >= start_date),
  ADD CONSTRAINT "calendar_events_start_chk"    CHECK (start_time IS NULL OR start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "calendar_events_end_chk"      CHECK (end_time IS NULL OR (start_time IS NOT NULL AND end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'));

-- ── No double booking ────────────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX "timetable_entries_teacher_slot_uq"
  ON "timetable_entries" (school_id, academic_year_id, day, period_id, teacher_id) WHERE teacher_id IS NOT NULL;
CREATE UNIQUE INDEX "timetable_entries_room_slot_uq"
  ON "timetable_entries" (school_id, academic_year_id, day, period_id, classroom_id) WHERE classroom_id IS NOT NULL;
CREATE UNIQUE INDEX "timetable_entries_class_slot_uq"
  ON "timetable_entries" (school_id, class_id, day, period_id, COALESCE(section_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ── A lesson must be consistent; closed years are frozen ─────────────────────────────────────
CREATE FUNCTION trg_timetable_entry_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; y uuid; s text;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  SELECT a.status, c.academic_year_id INTO s, y
    FROM classes c JOIN academic_years a ON a.school_id = c.school_id AND a.id = c.academic_year_id
   WHERE c.school_id = r.school_id AND c.id = r.class_id;
  IF s = 'CLOSED' THEN
    RAISE EXCEPTION 'the academic year is closed; its records can no longer change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF y IS DISTINCT FROM NEW.academic_year_id THEN
    RAISE EXCEPTION 'the lesson must be in the academic year of its class' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM class_subjects x WHERE x.school_id = NEW.school_id AND x.id = NEW.class_subject_id AND x.class_id = NEW.class_id) THEN
    RAISE EXCEPTION 'that subject is not taught in this class' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.section_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sections x WHERE x.school_id = NEW.school_id AND x.id = NEW.section_id AND x.class_id = NEW.class_id) THEN
    RAISE EXCEPTION 'that section belongs to another class' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM timetable_periods p WHERE p.school_id = NEW.school_id AND p.id = NEW.period_id AND p.kind = 'LESSON') THEN
    RAISE EXCEPTION 'lessons cannot be placed in a break' USING ERRCODE = 'check_violation';
  END IF;
  -- A whole-class lesson and a section lesson cannot share a slot. The lock orders two writers.
  PERFORM pg_advisory_xact_lock(hashtextextended('timetable:' || NEW.class_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM timetable_entries e
     WHERE e.school_id = NEW.school_id AND e.class_id = NEW.class_id AND e.day = NEW.day
       AND e.period_id = NEW.period_id AND e.id <> NEW.id
       AND (e.section_id IS NULL OR NEW.section_id IS NULL)
  ) THEN
    RAISE EXCEPTION 'the class already has a lesson in this period' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "timetable_entries_rules" BEFORE INSERT OR UPDATE OR DELETE ON "timetable_entries"
  FOR EACH ROW EXECUTE FUNCTION trg_timetable_entry_rules();

-- ── Standard triggers: version, fixed school, change feed for devices ────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['timetable_settings', 'timetable_periods', 'timetable_entries', 'timetable_substitutions', 'calendar_events'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_row_version()', t || '_row_version', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_school_id_immutable()', t || '_school_id_immutable', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_change_log()', t || '_change_log', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
END $$;
