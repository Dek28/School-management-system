-- Phase 16: library. Copies are tracked one by one; the database keeps a copy's status in step
-- with its loans and allows only one open loan per copy.

CREATE TABLE "library_terms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "library_terms_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "library_terms_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "library_terms_school_id_id_key" ON "library_terms"("school_id", "id");

CREATE TABLE "library_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "loan_days" INTEGER NOT NULL DEFAULT 14,
    "max_loans" INTEGER NOT NULL DEFAULT 3,
    "max_renewals" INTEGER NOT NULL DEFAULT 2,
    "fine_per_day" NUMERIC(14,2) NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "library_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "library_settings_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "library_settings_school_id_id_key" ON "library_settings"("school_id", "id");
CREATE UNIQUE INDEX "library_settings_school_id_key" ON "library_settings"("school_id");

CREATE TABLE "books" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "isbn" VARCHAR(13),
    "title" VARCHAR(200) NOT NULL,
    "publisher_id" UUID,
    "category_id" UUID,
    "published_year" INTEGER,
    "language" VARCHAR(40),
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "books_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "books_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "books_school_id_id_key" ON "books"("school_id", "id");
CREATE UNIQUE INDEX "books_school_id_isbn_key" ON "books"("school_id", "isbn");

CREATE TABLE "book_authors" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "book_authors_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "book_authors_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "book_authors_school_id_id_key" ON "book_authors"("school_id", "id");
CREATE UNIQUE INDEX "book_authors_school_id_book_id_author_id_key" ON "book_authors"("school_id", "book_id", "author_id");

CREATE TABLE "book_copies" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "accession_number" VARCHAR(40) NOT NULL,
    "barcode" VARCHAR(40) NOT NULL,
    "shelf_id" UUID,
    "condition" VARCHAR(10) NOT NULL DEFAULT 'GOOD',
    "status" VARCHAR(10) NOT NULL DEFAULT 'AVAILABLE',
    "price" NUMERIC(14,2),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "book_copies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "book_copies_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "book_copies_school_id_id_key" ON "book_copies"("school_id", "id");
CREATE UNIQUE INDEX "book_copies_school_id_accession_number_key" ON "book_copies"("school_id", "accession_number");
CREATE UNIQUE INDEX "book_copies_school_id_barcode_key" ON "book_copies"("school_id", "barcode");
CREATE INDEX "book_copies_school_id_book_id_idx" ON "book_copies"("school_id", "book_id");

CREATE TABLE "library_loans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "copy_id" UUID NOT NULL,
    "student_id" UUID,
    "membership_id" UUID,
    "loaned_on" DATE NOT NULL,
    "due_on" DATE NOT NULL,
    "returned_on" DATE,
    "status" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
    "renewals" INTEGER NOT NULL DEFAULT 0,
    "source" VARCHAR(10) NOT NULL DEFAULT 'ONLINE',
    "issued_by_id" UUID NOT NULL,
    "returned_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "library_loans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "library_loans_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "library_loans_school_id_id_key" ON "library_loans"("school_id", "id");
CREATE INDEX "library_loans_school_id_status_due_on_idx" ON "library_loans"("school_id", "status", "due_on");
CREATE INDEX "library_loans_school_id_student_id_idx" ON "library_loans"("school_id", "student_id");

CREATE TABLE "library_reservations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "student_id" UUID,
    "membership_id" UUID,
    "status" VARCHAR(10) NOT NULL DEFAULT 'WAITING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "library_reservations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "library_reservations_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "library_reservations_school_id_id_key" ON "library_reservations"("school_id", "id");

CREATE TABLE "library_fines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "student_id" UUID,
    "membership_id" UUID,
    "kind" VARCHAR(10) NOT NULL,
    "amount" NUMERIC(14,2) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
    "note" VARCHAR(200),
    "settled_at" TIMESTAMPTZ(3),
    "settled_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "library_fines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "library_fines_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "library_fines_school_id_id_key" ON "library_fines"("school_id", "id");
CREATE UNIQUE INDEX "library_fines_school_id_loan_id_kind_key" ON "library_fines"("school_id", "loan_id", "kind");

CREATE TABLE "library_circulation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "type" VARCHAR(10) NOT NULL,
    "copy_id" UUID NOT NULL,
    "student_id" UUID,
    "on_date" DATE NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'APPLIED',
    "problem" VARCHAR(200),
    "loan_id" UUID,
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "library_circulation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "library_circulation_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "library_circulation_school_id_id_key" ON "library_circulation"("school_id", "id");

ALTER TABLE "books" ADD CONSTRAINT "books_school_id_publisher_id_fkey" FOREIGN KEY ("school_id", "publisher_id") REFERENCES "library_terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "books" ADD CONSTRAINT "books_school_id_category_id_fkey" FOREIGN KEY ("school_id", "category_id") REFERENCES "library_terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "book_authors" ADD CONSTRAINT "book_authors_school_id_book_id_fkey" FOREIGN KEY ("school_id", "book_id") REFERENCES "books"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "book_authors" ADD CONSTRAINT "book_authors_school_id_author_id_fkey" FOREIGN KEY ("school_id", "author_id") REFERENCES "library_terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "book_copies" ADD CONSTRAINT "book_copies_school_id_book_id_fkey" FOREIGN KEY ("school_id", "book_id") REFERENCES "books"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "book_copies" ADD CONSTRAINT "book_copies_school_id_shelf_id_fkey" FOREIGN KEY ("school_id", "shelf_id") REFERENCES "library_terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_school_id_copy_id_fkey" FOREIGN KEY ("school_id", "copy_id") REFERENCES "book_copies"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_school_id_membership_id_fkey" FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_reservations" ADD CONSTRAINT "library_reservations_school_id_book_id_fkey" FOREIGN KEY ("school_id", "book_id") REFERENCES "books"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_reservations" ADD CONSTRAINT "library_reservations_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_reservations" ADD CONSTRAINT "library_reservations_school_id_membership_id_fkey" FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_fines" ADD CONSTRAINT "library_fines_school_id_loan_id_fkey" FOREIGN KEY ("school_id", "loan_id") REFERENCES "library_loans"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_fines" ADD CONSTRAINT "library_fines_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_fines" ADD CONSTRAINT "library_fines_school_id_membership_id_fkey" FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_circulation" ADD CONSTRAINT "library_circulation_school_id_copy_id_fkey" FOREIGN KEY ("school_id", "copy_id") REFERENCES "book_copies"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "library_circulation" ADD CONSTRAINT "library_circulation_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "library_terms" ADD CONSTRAINT "library_terms_values" CHECK (kind IN ('AUTHOR', 'PUBLISHER', 'CATEGORY', 'SHELF'));
CREATE UNIQUE INDEX "library_terms_name_key" ON "library_terms"("school_id", "kind", lower("name"));
ALTER TABLE "library_settings" ADD CONSTRAINT "library_settings_values" CHECK (
  loan_days BETWEEN 1 AND 365 AND max_loans BETWEEN 1 AND 100 AND max_renewals BETWEEN 0 AND 20 AND fine_per_day >= 0);
ALTER TABLE "book_copies" ADD CONSTRAINT "book_copies_values" CHECK (
  condition IN ('GOOD', 'DAMAGED') AND status IN ('AVAILABLE', 'ON_LOAN', 'LOST', 'WITHDRAWN') AND (price IS NULL OR price >= 0));
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_values" CHECK (
  (student_id IS NULL) <> (membership_id IS NULL)
  AND status IN ('OPEN', 'RETURNED', 'LOST') AND source IN ('ONLINE', 'OFFLINE')
  AND due_on >= loaned_on AND (returned_on IS NULL OR returned_on >= loaned_on)
  AND (status = 'RETURNED') = (returned_on IS NOT NULL));
-- The rule that keeps inventory true: a physical copy is with at most one borrower.
CREATE UNIQUE INDEX "library_loans_open_copy_key" ON "library_loans"("school_id", "copy_id") WHERE status = 'OPEN';
ALTER TABLE "library_reservations" ADD CONSTRAINT "library_reservations_values" CHECK (
  (student_id IS NULL) <> (membership_id IS NULL) AND status IN ('WAITING', 'FULFILLED', 'CANCELLED'));
CREATE UNIQUE INDEX "library_reservations_waiting_key" ON "library_reservations"("school_id", "book_id", COALESCE("student_id", "membership_id")) WHERE status = 'WAITING';
ALTER TABLE "library_fines" ADD CONSTRAINT "library_fines_values" CHECK (
  (student_id IS NULL) <> (membership_id IS NULL) AND kind IN ('OVERDUE', 'LOST', 'DAMAGED') AND amount > 0
  AND status IN ('OPEN', 'PAID', 'WAIVED') AND (status = 'OPEN') = (settled_at IS NULL));
ALTER TABLE "library_circulation" ADD CONSTRAINT "library_circulation_values" CHECK (
  type IN ('LOAN', 'RETURN') AND status IN ('APPLIED', 'NEEDS_REVIEW', 'DISMISSED') AND (type = 'RETURN' OR student_id IS NOT NULL));

-- A copy is ON_LOAN exactly when it has an open loan.
CREATE FUNCTION trg_library_copy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.status = 'ON_LOAN') <> EXISTS (
       SELECT 1 FROM library_loans WHERE school_id = NEW.school_id AND copy_id = NEW.id AND status = 'OPEN') THEN
    RAISE EXCEPTION 'The status of a copy must match its loans' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "book_copies_guard" BEFORE INSERT OR UPDATE ON "book_copies"
  FOR EACH ROW EXECUTE FUNCTION trg_library_copy_guard();

CREATE FUNCTION trg_library_loan_copy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_status text;
BEGIN
  SELECT status INTO current_status FROM book_copies WHERE school_id = NEW.school_id AND id = NEW.copy_id FOR UPDATE;
  IF TG_OP = 'INSERT' AND NEW.status = 'OPEN' AND current_status <> 'AVAILABLE' THEN
    RAISE EXCEPTION 'That copy is not available' USING ERRCODE = '23505';
  END IF;
  UPDATE book_copies SET updated_at = now(), version = version + 1, status = CASE
      WHEN NEW.status = 'OPEN' THEN 'ON_LOAN' WHEN NEW.status = 'LOST' THEN 'LOST' ELSE 'AVAILABLE' END
    WHERE school_id = NEW.school_id AND id = NEW.copy_id
      AND (TG_OP = 'INSERT' OR OLD.status <> NEW.status);
  RETURN NULL;
END $$;
CREATE TRIGGER "library_loans_copy" AFTER INSERT OR UPDATE ON "library_loans"
  FOR EACH ROW EXECUTE FUNCTION trg_library_loan_copy();

-- History cannot be rewritten: who had what, and what was charged, stay as they were.
CREATE TRIGGER "library_loans_fixed" BEFORE UPDATE ON "library_loans"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('copy_id', 'student_id', 'membership_id', 'loaned_on', 'source', 'issued_by_id');
CREATE TRIGGER "library_fines_fixed" BEFORE UPDATE ON "library_fines"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('loan_id', 'student_id', 'membership_id', 'kind', 'amount');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['library_terms', 'library_settings', 'books', 'book_authors', 'book_copies', 'library_loans', 'library_reservations', 'library_fines', 'library_circulation'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
  -- Devices keep the copy list and learn what became of what they recorded offline.
  FOREACH t IN ARRAY ARRAY['book_copies', 'library_circulation'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_change_log()', t || '_change_log', t);
  END LOOP;
END $$;
