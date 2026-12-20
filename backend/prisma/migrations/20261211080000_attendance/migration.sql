-- CreateTable
CREATE TABLE "attendance_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "periods_per_day" SMALLINT NOT NULL DEFAULT 0,
    "approval_required" BOOLEAN NOT NULL DEFAULT false,
    "late_counts_as_present" BOOLEAN NOT NULL DEFAULT true,
    "excused_rule" VARCHAR(8) NOT NULL DEFAULT 'EXCLUDE',
    "correction_window_days" SMALLINT NOT NULL DEFAULT 7,
    "low_threshold" SMALLINT NOT NULL DEFAULT 75,
    "staff_late_after" VARCHAR(5) NOT NULL DEFAULT '08:00',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "attendance_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_attendance" (
    "id" UUID NOT NULL,
    "school_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "session" SMALLINT NOT NULL DEFAULT 0,
    "status" VARCHAR(8) NOT NULL,
    "remark" VARCHAR(300),
    "marked_by" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "approved_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "student_attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_attendance" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "status" VARCHAR(8) NOT NULL,
    "check_in" VARCHAR(5),
    "check_out" VARCHAR(5),
    "remark" VARCHAR(300),
    "recorded_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "staff_attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "attendance_id" UUID NOT NULL,
    "guardian_id" UUID NOT NULL,
    "channel" VARCHAR(8) NOT NULL,
    "status" VARCHAR(8) NOT NULL,
    "reason" VARCHAR(200),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attendance_settings_school_id_key" ON "attendance_settings"("school_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_settings_school_id_id_key" ON "attendance_settings"("school_id", "id");

-- CreateIndex
CREATE INDEX "student_attendance_school_id_class_id_date_idx" ON "student_attendance"("school_id", "class_id", "date");

-- CreateIndex
CREATE INDEX "student_attendance_school_id_student_id_date_idx" ON "student_attendance"("school_id", "student_id", "date");

-- CreateIndex
CREATE INDEX "student_attendance_school_id_date_idx" ON "student_attendance"("school_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "student_attendance_school_id_id_key" ON "student_attendance"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "student_attendance_school_id_enrollment_id_date_session_key" ON "student_attendance"("school_id", "enrollment_id", "date", "session");

-- CreateIndex
CREATE INDEX "staff_attendance_school_id_date_idx" ON "staff_attendance"("school_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "staff_attendance_school_id_id_key" ON "staff_attendance"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_attendance_school_id_staff_id_date_key" ON "staff_attendance"("school_id", "staff_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_notifications_school_id_id_key" ON "attendance_notifications"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_notifications_school_id_attendance_id_guardian_i_key" ON "attendance_notifications"("school_id", "attendance_id", "guardian_id");

-- AddForeignKey
ALTER TABLE "attendance_settings" ADD CONSTRAINT "attendance_settings_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_attendance" ADD CONSTRAINT "student_attendance_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_attendance" ADD CONSTRAINT "student_attendance_school_id_enrollment_id_fkey" FOREIGN KEY ("school_id", "enrollment_id") REFERENCES "enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_notifications" ADD CONSTRAINT "attendance_notifications_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_notifications" ADD CONSTRAINT "attendance_notifications_school_id_attendance_id_fkey" FOREIGN KEY ("school_id", "attendance_id") REFERENCES "student_attendance"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Value rules ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE "attendance_settings"
  ADD CONSTRAINT "attendance_settings_periods_chk" CHECK (periods_per_day BETWEEN 0 AND 12),
  ADD CONSTRAINT "attendance_settings_excused_chk" CHECK (excused_rule IN ('EXCLUDE', 'PRESENT', 'ABSENT')),
  ADD CONSTRAINT "attendance_settings_window_chk"  CHECK (correction_window_days BETWEEN 0 AND 366),
  ADD CONSTRAINT "attendance_settings_low_chk"     CHECK (low_threshold BETWEEN 0 AND 100),
  ADD CONSTRAINT "attendance_settings_late_chk"    CHECK (staff_late_after ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

ALTER TABLE "student_attendance"
  ADD CONSTRAINT "student_attendance_status_chk"   CHECK (status IN ('PRESENT', 'ABSENT', 'LATE', 'EXCUSED')),
  ADD CONSTRAINT "student_attendance_session_chk"  CHECK (session BETWEEN 0 AND 12),
  ADD CONSTRAINT "student_attendance_approval_chk" CHECK ((approved_at IS NULL) = (approved_by IS NULL));

ALTER TABLE "staff_attendance"
  ADD CONSTRAINT "staff_attendance_status_chk" CHECK (status IN ('PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE', 'EXCUSED')),
  ADD CONSTRAINT "staff_attendance_in_chk"     CHECK (check_in IS NULL OR check_in ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "staff_attendance_out_chk"    CHECK (check_out IS NULL OR check_out ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "staff_attendance_order_chk"  CHECK (check_out IS NULL OR (check_in IS NOT NULL AND check_out >= check_in)),
  ADD CONSTRAINT "staff_attendance_absent_chk" CHECK (status IN ('PRESENT', 'LATE') OR check_in IS NULL);

ALTER TABLE "attendance_notifications"
  ADD CONSTRAINT "attendance_notifications_status_chk" CHECK (status IN ('SENT', 'SKIPPED', 'FAILED'));

-- ── Standard triggers: version, fixed school ─────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_settings', 'student_attendance', 'staff_attendance', 'attendance_notifications'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_row_version()', t || '_row_version', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_school_id_immutable()', t || '_school_id_immutable', t);
  END LOOP;
  -- Devices download these two.
  FOREACH t IN ARRAY ARRAY['attendance_settings', 'student_attendance'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_change_log()', t || '_change_log', t);
  END LOOP;
END $$;

CREATE TRIGGER "student_attendance_fixed" BEFORE UPDATE ON "student_attendance"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('enrollment_id', 'student_id', 'class_id', 'date', 'session');
CREATE TRIGGER "staff_attendance_fixed" BEFORE UPDATE ON "staff_attendance"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('staff_id', 'date');

-- ── A record must match its enrollment; closed years are frozen; nothing is deleted ──────────
CREATE FUNCTION trg_student_attendance_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  e record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'attendance records cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  SELECT en.student_id, en.class_id, en.start_date, en.end_date, y.status AS year_status
    INTO e
    FROM enrollments en
    JOIN academic_years y ON y.school_id = en.school_id AND y.id = en.academic_year_id
   WHERE en.school_id = NEW.school_id AND en.id = NEW.enrollment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'enrollment not found' USING ERRCODE = 'check_violation';
  END IF;
  IF e.year_status = 'CLOSED' THEN
    RAISE EXCEPTION 'the academic year is closed; its records can no longer change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.student_id <> e.student_id OR NEW.class_id <> e.class_id THEN
      RAISE EXCEPTION 'attendance does not match the enrollment' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.date < e.start_date OR (e.end_date IS NOT NULL AND NEW.date > e.end_date) THEN
      RAISE EXCEPTION 'the student was not enrolled in this class on that date' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "student_attendance_rules" BEFORE INSERT OR UPDATE OR DELETE ON "student_attendance"
  FOR EACH ROW EXECUTE FUNCTION trg_student_attendance_rules();

-- ── Forced row-level security ────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_settings', 'student_attendance', 'staff_attendance', 'attendance_notifications'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
END $$;
