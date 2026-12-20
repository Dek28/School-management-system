-- A student's own login. Parents already link through guardians.membership_id.
ALTER TABLE "students" ADD COLUMN "membership_id" UUID;

CREATE UNIQUE INDEX "students_school_id_membership_id_key" ON "students"("school_id", "membership_id");

ALTER TABLE "students" ADD CONSTRAINT "students_school_id_membership_id_fkey"
  FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- One login cannot be both a student and a guardian: it would mix a child's own view with a
-- parent's view of other children.
CREATE FUNCTION trg_student_account_exclusive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.membership_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM guardians g
        WHERE g.school_id = NEW.school_id AND g.membership_id = NEW.membership_id) THEN
    RAISE EXCEPTION 'that account is already linked to a guardian' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "students_account_exclusive" BEFORE INSERT OR UPDATE OF membership_id ON "students"
  FOR EACH ROW EXECUTE FUNCTION trg_student_account_exclusive();

CREATE FUNCTION trg_guardian_account_exclusive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.membership_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM students s
        WHERE s.school_id = NEW.school_id AND s.membership_id = NEW.membership_id) THEN
    RAISE EXCEPTION 'that account is already linked to a student' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "guardians_account_exclusive" BEFORE INSERT OR UPDATE OF membership_id ON "guardians"
  FOR EACH ROW EXECUTE FUNCTION trg_guardian_account_exclusive();
