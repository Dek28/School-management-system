-- CreateTable
CREATE TABLE "grading_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "pass_mark" DECIMAL(5,2) NOT NULL DEFAULT 50,
    "rounding" VARCHAR(8) NOT NULL DEFAULT 'NEAREST',
    "decimals" SMALLINT NOT NULL DEFAULT 1,
    "ranking_enabled" BOOLEAN NOT NULL DEFAULT false,
    "ranking_ties" VARCHAR(5) NOT NULL DEFAULT 'SHARE',
    "promotion_min_average" DECIMAL(5,2) NOT NULL DEFAULT 50,
    "promotion_max_failed" SMALLINT NOT NULL DEFAULT 2,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "grading_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grade_bands" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "letter" VARCHAR(5) NOT NULL,
    "min_percent" DECIMAL(5,2) NOT NULL,
    "remark" VARCHAR(50),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "grade_bands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subject_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "pass_mark" DECIMAL(5,2),
    "in_average" BOOLEAN NOT NULL DEFAULT true,
    "required_for_promotion" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "subject_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exams" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "type" VARCHAR(14) NOT NULL,
    "weight" DECIMAL(5,2) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "exams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_papers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "class_subject_id" UUID NOT NULL,
    "date" DATE,
    "start_time" VARCHAR(5),
    "end_time" VARCHAR(5),
    "max_marks" DECIMAL(6,2) NOT NULL,
    "status" VARCHAR(9) NOT NULL DEFAULT 'DRAFT',
    "submitted_at" TIMESTAMPTZ(3),
    "submitted_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "reviewed_by" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "approved_by" UUID,
    "published_at" TIMESTAMPTZ(3),
    "published_by" UUID,
    "publish_count" SMALLINT NOT NULL DEFAULT 0,
    "note" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "exam_papers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marks" (
    "id" UUID NOT NULL,
    "school_id" UUID NOT NULL,
    "paper_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "status" VARCHAR(6) NOT NULL,
    "score" DECIMAL(6,2),
    "remark" VARCHAR(300),
    "entered_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "marks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mark_corrections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "mark_id" UUID NOT NULL,
    "new_status" VARCHAR(6) NOT NULL,
    "new_score" DECIMAL(6,2),
    "new_remark" VARCHAR(300),
    "reason" VARCHAR(300) NOT NULL,
    "requested_by" UUID NOT NULL,
    "state" VARCHAR(8) NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMPTZ(3),
    "decided_by" UUID,
    "decision_note" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "mark_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "grading_settings_school_id_key" ON "grading_settings"("school_id");

-- CreateIndex
CREATE UNIQUE INDEX "grading_settings_school_id_id_key" ON "grading_settings"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "grade_bands_school_id_id_key" ON "grade_bands"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "grade_bands_school_id_letter_key" ON "grade_bands"("school_id", "letter");

-- CreateIndex
CREATE UNIQUE INDEX "grade_bands_school_id_min_percent_key" ON "grade_bands"("school_id", "min_percent");

-- CreateIndex
CREATE UNIQUE INDEX "subject_rules_school_id_id_key" ON "subject_rules"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "subject_rules_school_id_subject_id_key" ON "subject_rules"("school_id", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "exams_school_id_id_key" ON "exams"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exams_school_id_term_id_name_key" ON "exams"("school_id", "term_id", "name");

-- CreateIndex
CREATE INDEX "exam_papers_school_id_class_id_idx" ON "exam_papers"("school_id", "class_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_papers_school_id_id_key" ON "exam_papers"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_papers_school_id_exam_id_class_subject_id_key" ON "exam_papers"("school_id", "exam_id", "class_subject_id");

-- CreateIndex
CREATE INDEX "marks_school_id_student_id_idx" ON "marks"("school_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "marks_school_id_id_key" ON "marks"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "marks_school_id_paper_id_enrollment_id_key" ON "marks"("school_id", "paper_id", "enrollment_id");

-- CreateIndex
CREATE INDEX "mark_corrections_school_id_state_idx" ON "mark_corrections"("school_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "mark_corrections_school_id_id_key" ON "mark_corrections"("school_id", "id");

-- AddForeignKey
ALTER TABLE "grading_settings" ADD CONSTRAINT "grading_settings_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grade_bands" ADD CONSTRAINT "grade_bands_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_rules" ADD CONSTRAINT "subject_rules_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_rules" ADD CONSTRAINT "subject_rules_school_id_subject_id_fkey" FOREIGN KEY ("school_id", "subject_id") REFERENCES "subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_school_id_term_id_fkey" FOREIGN KEY ("school_id", "term_id") REFERENCES "terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_school_id_exam_id_fkey" FOREIGN KEY ("school_id", "exam_id") REFERENCES "exams"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_school_id_class_subject_id_fkey" FOREIGN KEY ("school_id", "class_subject_id") REFERENCES "class_subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marks" ADD CONSTRAINT "marks_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marks" ADD CONSTRAINT "marks_school_id_paper_id_fkey" FOREIGN KEY ("school_id", "paper_id") REFERENCES "exam_papers"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marks" ADD CONSTRAINT "marks_school_id_enrollment_id_fkey" FOREIGN KEY ("school_id", "enrollment_id") REFERENCES "enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marks" ADD CONSTRAINT "marks_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mark_corrections" ADD CONSTRAINT "mark_corrections_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mark_corrections" ADD CONSTRAINT "mark_corrections_school_id_mark_id_fkey" FOREIGN KEY ("school_id", "mark_id") REFERENCES "marks"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Value rules ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE "grading_settings"
  ADD CONSTRAINT "grading_settings_pass_chk"     CHECK (pass_mark BETWEEN 0 AND 100),
  ADD CONSTRAINT "grading_settings_rounding_chk" CHECK (rounding IN ('NEAREST', 'UP', 'DOWN', 'NONE')),
  ADD CONSTRAINT "grading_settings_decimals_chk" CHECK (decimals BETWEEN 0 AND 2),
  ADD CONSTRAINT "grading_settings_ties_chk"     CHECK (ranking_ties IN ('SHARE', 'DENSE')),
  ADD CONSTRAINT "grading_settings_promo_chk"    CHECK (promotion_min_average BETWEEN 0 AND 100 AND promotion_max_failed BETWEEN 0 AND 50);
ALTER TABLE "grade_bands"
  ADD CONSTRAINT "grade_bands_min_chk" CHECK (min_percent BETWEEN 0 AND 100);
ALTER TABLE "subject_rules"
  ADD CONSTRAINT "subject_rules_pass_chk" CHECK (pass_mark IS NULL OR pass_mark BETWEEN 0 AND 100);
ALTER TABLE "exams"
  ADD CONSTRAINT "exams_type_chk"   CHECK (type IN ('QUIZ', 'ASSIGNMENT', 'CONTINUOUS', 'MIDTERM', 'FINAL', 'SUPPLEMENTARY')),
  ADD CONSTRAINT "exams_weight_chk" CHECK (weight > 0 AND weight <= 100);
ALTER TABLE "exam_papers"
  ADD CONSTRAINT "exam_papers_status_chk" CHECK (status IN ('DRAFT', 'SUBMITTED', 'REVIEWED', 'APPROVED', 'PUBLISHED')),
  ADD CONSTRAINT "exam_papers_max_chk"    CHECK (max_marks > 0),
  ADD CONSTRAINT "exam_papers_start_chk"  CHECK (start_time IS NULL OR start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "exam_papers_end_chk"    CHECK (end_time IS NULL OR (start_time IS NOT NULL AND end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND end_time > start_time));
ALTER TABLE "marks"
  ADD CONSTRAINT "marks_status_chk" CHECK (status IN ('SCORED', 'ABSENT', 'EXEMPT')),
  ADD CONSTRAINT "marks_score_chk"  CHECK ((status = 'SCORED') = (score IS NOT NULL) AND (score IS NULL OR score >= 0));
ALTER TABLE "mark_corrections"
  ADD CONSTRAINT "mark_corrections_state_chk"  CHECK (state IN ('PENDING', 'APPROVED', 'REJECTED')),
  ADD CONSTRAINT "mark_corrections_status_chk" CHECK (new_status IN ('SCORED', 'ABSENT', 'EXEMPT')),
  ADD CONSTRAINT "mark_corrections_score_chk"  CHECK ((new_status = 'SCORED') = (new_score IS NOT NULL) AND (new_score IS NULL OR new_score >= 0));

-- ── Standard triggers ────────────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['grading_settings', 'grade_bands', 'subject_rules', 'exams', 'exam_papers', 'marks', 'mark_corrections'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_row_version()', t || '_row_version', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_school_id_immutable()', t || '_school_id_immutable', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
  -- Devices download these.
  FOREACH t IN ARRAY ARRAY['grading_settings', 'grade_bands', 'exams', 'exam_papers', 'marks'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_change_log()', t || '_change_log', t);
  END LOOP;
END $$;

CREATE TRIGGER "exams_fixed" BEFORE UPDATE ON "exams"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('academic_year_id', 'term_id');
CREATE TRIGGER "exam_papers_fixed" BEFORE UPDATE ON "exam_papers"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('exam_id', 'class_id', 'class_subject_id');
CREATE TRIGGER "marks_fixed" BEFORE UPDATE ON "marks"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('paper_id', 'enrollment_id', 'student_id');

-- ── Exams: the term belongs to the year; a closed year is frozen ─────────────────────────────
CREATE FUNCTION trg_exam_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; s text;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  SELECT status INTO s FROM academic_years WHERE school_id = r.school_id AND id = r.academic_year_id;
  IF s = 'CLOSED' THEN
    RAISE EXCEPTION 'the academic year is closed; its records can no longer change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (
    SELECT 1 FROM terms t WHERE t.school_id = NEW.school_id AND t.id = NEW.term_id AND t.academic_year_id = NEW.academic_year_id
  ) THEN
    RAISE EXCEPTION 'the term does not belong to that academic year' USING ERRCODE = 'check_violation';
  END IF;
  RETURN r;
END $$;
CREATE TRIGGER "exams_rules" BEFORE INSERT OR UPDATE OR DELETE ON "exams"
  FOR EACH ROW EXECUTE FUNCTION trg_exam_rules();

-- ── Papers: matching class and year, controlled status changes ───────────────────────────────
CREATE FUNCTION trg_exam_paper_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE y uuid; ys text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' OR EXISTS (SELECT 1 FROM marks m WHERE m.school_id = OLD.school_id AND m.paper_id = OLD.id) THEN
      RAISE EXCEPTION 'a paper with marks or past draft cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT e.academic_year_id INTO y FROM exams e WHERE e.school_id = NEW.school_id AND e.id = NEW.exam_id;
  SELECT status INTO ys FROM academic_years WHERE school_id = NEW.school_id AND id = y;
  IF ys = 'CLOSED' THEN
    RAISE EXCEPTION 'the academic year is closed; its records can no longer change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM class_subjects cs JOIN classes c ON c.school_id = cs.school_id AND c.id = cs.class_id
       WHERE cs.school_id = NEW.school_id AND cs.id = NEW.class_subject_id AND cs.class_id = NEW.class_id AND c.academic_year_id = y
    ) THEN
      RAISE EXCEPTION 'that subject is not taught in this class this year' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'a paper starts as a draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'DRAFT'     AND NEW.status = 'SUBMITTED')
    OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('REVIEWED', 'DRAFT'))
    OR (OLD.status = 'REVIEWED'  AND NEW.status IN ('APPROVED', 'DRAFT'))
    OR (OLD.status = 'APPROVED'  AND NEW.status IN ('PUBLISHED', 'DRAFT'))
    OR (OLD.status = 'PUBLISHED' AND NEW.status IN ('DRAFT', 'APPROVED'))
  ) THEN
    RAISE EXCEPTION 'a paper cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.max_marks <> OLD.max_marks THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'the maximum can only change while the paper is a draft' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM marks m WHERE m.school_id = NEW.school_id AND m.paper_id = NEW.id AND m.score > NEW.max_marks) THEN
      RAISE EXCEPTION 'some marks are above the new maximum' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "exam_papers_rules" BEFORE INSERT OR UPDATE OR DELETE ON "exam_papers"
  FOR EACH ROW EXECUTE FUNCTION trg_exam_paper_rules();

-- ── Marks: never above the maximum, only for the class, only while a draft ───────────────────
CREATE FUNCTION trg_mark_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record; ys text; e record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'marks cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  SELECT pa.max_marks, pa.status, pa.class_id, x.academic_year_id INTO p
    FROM exam_papers pa JOIN exams x ON x.school_id = pa.school_id AND x.id = pa.exam_id
   WHERE pa.school_id = NEW.school_id AND pa.id = NEW.paper_id;
  SELECT status INTO ys FROM academic_years WHERE school_id = NEW.school_id AND id = p.academic_year_id;
  IF ys = 'CLOSED' THEN
    RAISE EXCEPTION 'the academic year is closed; its records can no longer change' USING ERRCODE = 'check_violation';
  END IF;
  IF p.status <> 'DRAFT' AND current_setting('app.mark_correction', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'marks can only change while the paper is a draft' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.score IS NOT NULL AND NEW.score > p.max_marks THEN
    RAISE EXCEPTION 'the mark is above the maximum of the paper' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT en.student_id, en.class_id, en.academic_year_id INTO e
      FROM enrollments en WHERE en.school_id = NEW.school_id AND en.id = NEW.enrollment_id;
    IF NOT FOUND OR e.student_id <> NEW.student_id OR e.class_id <> p.class_id OR e.academic_year_id <> p.academic_year_id THEN
      RAISE EXCEPTION 'the student is not enrolled in the class of this paper' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "marks_rules" BEFORE INSERT OR UPDATE OR DELETE ON "marks"
  FOR EACH ROW EXECUTE FUNCTION trg_mark_rules();
