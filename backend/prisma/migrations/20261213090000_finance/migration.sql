-- CreateTable
CREATE TABLE "finance_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "offline_payments_enabled" BOOLEAN NOT NULL DEFAULT false,
    "offline_payment_limit" DECIMAL(14,2),
    "offline_daily_limit" DECIMAL(14,2),
    "expense_approval_required" BOOLEAN NOT NULL DEFAULT true,
    "expense_approval_threshold" DECIMAL(14,2),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "finance_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fee_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_structures" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "term_id" UUID,
    "grade_level_id" UUID,
    "class_id" UUID,
    "fee_category_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fee_structures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_adjustments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "fee_category_id" UUID,
    "kind" VARCHAR(11) NOT NULL,
    "method" VARCHAR(7) NOT NULL,
    "value" DECIMAL(14,2) NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "student_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "term_id" UUID,
    "number" VARCHAR(30) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "issue_date" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "status" VARCHAR(9) NOT NULL DEFAULT 'ISSUED',
    "total_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "note" VARCHAR(300),
    "cancel_reason" VARCHAR(300),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "created_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "line_type" VARCHAR(11) NOT NULL,
    "fee_category_id" UUID NOT NULL,
    "fee_structure_id" UUID,
    "adjustment_id" UUID,
    "description" VARCHAR(150) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_methods" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "requires_reference" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opening_float" DECIMAL(14,2) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),
    "expected_amount" DECIMAL(14,2),
    "counted_amount" DECIMAL(14,2),
    "note" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "cash_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "method_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "paid_on" DATE NOT NULL,
    "reference" VARCHAR(80),
    "payer_name" VARCHAR(150),
    "note" VARCHAR(300),
    "status" VARCHAR(20) NOT NULL,
    "verification" VARCHAR(17) NOT NULL DEFAULT 'MANUAL',
    "source" VARCHAR(7) NOT NULL DEFAULT 'ONLINE',
    "idempotency_key" VARCHAR(80) NOT NULL,
    "provisional_ref" VARCHAR(40),
    "receipt_number" VARCHAR(30),
    "review_flags" VARCHAR(200),
    "received_by_id" UUID NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3),
    "confirmed_by_id" UUID,
    "rejected_reason" VARCHAR(300),
    "cash_session_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reason" VARCHAR(300),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_reversals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "reversed_by_id" UUID NOT NULL,
    "cash_session_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_reversals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "method_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reference" VARCHAR(80),
    "reason" VARCHAR(300) NOT NULL,
    "refunded_by_id" UUID NOT NULL,
    "cash_session_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "method_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "spent_on" DATE NOT NULL,
    "payee" VARCHAR(150) NOT NULL,
    "description" VARCHAR(300) NOT NULL,
    "reference" VARCHAR(80),
    "status" VARCHAR(8) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "decision_note" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "expense_id" UUID NOT NULL,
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

    CONSTRAINT "expense_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "finance_settings_school_id_id_key" ON "finance_settings"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_settings_school_id_key" ON "finance_settings"("school_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_categories_school_id_id_key" ON "fee_categories"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_categories_school_id_name_key" ON "fee_categories"("school_id", "name");

-- CreateIndex
CREATE INDEX "fee_structures_school_id_academic_year_id_idx" ON "fee_structures"("school_id", "academic_year_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_structures_school_id_id_key" ON "fee_structures"("school_id", "id");

-- CreateIndex
CREATE INDEX "student_adjustments_school_id_student_id_idx" ON "student_adjustments"("school_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_adjustments_school_id_id_key" ON "student_adjustments"("school_id", "id");

-- CreateIndex
CREATE INDEX "invoices_school_id_student_id_idx" ON "invoices"("school_id", "student_id");

-- CreateIndex
CREATE INDEX "invoices_school_id_status_due_date_idx" ON "invoices"("school_id", "status", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_school_id_id_key" ON "invoices"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_school_id_number_key" ON "invoices"("school_id", "number");

-- CreateIndex
CREATE INDEX "invoice_lines_school_id_invoice_id_idx" ON "invoice_lines"("school_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_school_id_id_key" ON "invoice_lines"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_methods_school_id_id_key" ON "payment_methods"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_methods_school_id_code_key" ON "payment_methods"("school_id", "code");

-- CreateIndex
CREATE INDEX "cash_sessions_school_id_user_id_idx" ON "cash_sessions"("school_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_sessions_school_id_id_key" ON "cash_sessions"("school_id", "id");

-- CreateIndex
CREATE INDEX "payments_school_id_student_id_idx" ON "payments"("school_id", "student_id");

-- CreateIndex
CREATE INDEX "payments_school_id_status_paid_on_idx" ON "payments"("school_id", "status", "paid_on");

-- CreateIndex
CREATE UNIQUE INDEX "payments_school_id_id_key" ON "payments"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_school_id_idempotency_key_key" ON "payments"("school_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "payments_school_id_receipt_number_key" ON "payments"("school_id", "receipt_number");

-- CreateIndex
CREATE INDEX "payment_allocations_school_id_payment_id_idx" ON "payment_allocations"("school_id", "payment_id");

-- CreateIndex
CREATE INDEX "payment_allocations_school_id_invoice_id_idx" ON "payment_allocations"("school_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_allocations_school_id_id_key" ON "payment_allocations"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_reversals_school_id_id_key" ON "payment_reversals"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_reversals_school_id_payment_id_key" ON "payment_reversals"("school_id", "payment_id");

-- CreateIndex
CREATE INDEX "refunds_school_id_payment_id_idx" ON "refunds"("school_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_school_id_id_key" ON "refunds"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_school_id_id_key" ON "expense_categories"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_school_id_name_key" ON "expense_categories"("school_id", "name");

-- CreateIndex
CREATE INDEX "expenses_school_id_status_spent_on_idx" ON "expenses"("school_id", "status", "spent_on");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_school_id_id_key" ON "expenses"("school_id", "id");

-- CreateIndex
CREATE INDEX "expense_files_school_id_expense_id_idx" ON "expense_files"("school_id", "expense_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_files_school_id_id_key" ON "expense_files"("school_id", "id");

-- AddForeignKey
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_categories" ADD CONSTRAINT "fee_categories_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_term_id_fkey" FOREIGN KEY ("school_id", "term_id") REFERENCES "terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_grade_level_id_fkey" FOREIGN KEY ("school_id", "grade_level_id") REFERENCES "grade_levels"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_fee_category_id_fkey" FOREIGN KEY ("school_id", "fee_category_id") REFERENCES "fee_categories"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_adjustments" ADD CONSTRAINT "student_adjustments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_adjustments" ADD CONSTRAINT "student_adjustments_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_adjustments" ADD CONSTRAINT "student_adjustments_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_adjustments" ADD CONSTRAINT "student_adjustments_school_id_fee_category_id_fkey" FOREIGN KEY ("school_id", "fee_category_id") REFERENCES "fee_categories"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_school_id_term_id_fkey" FOREIGN KEY ("school_id", "term_id") REFERENCES "terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_school_id_invoice_id_fkey" FOREIGN KEY ("school_id", "invoice_id") REFERENCES "invoices"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_school_id_fee_category_id_fkey" FOREIGN KEY ("school_id", "fee_category_id") REFERENCES "fee_categories"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_school_id_adjustment_id_fkey" FOREIGN KEY ("school_id", "adjustment_id") REFERENCES "student_adjustments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_school_id_method_id_fkey" FOREIGN KEY ("school_id", "method_id") REFERENCES "payment_methods"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_school_id_cash_session_id_fkey" FOREIGN KEY ("school_id", "cash_session_id") REFERENCES "cash_sessions"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_school_id_payment_id_fkey" FOREIGN KEY ("school_id", "payment_id") REFERENCES "payments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_school_id_invoice_id_fkey" FOREIGN KEY ("school_id", "invoice_id") REFERENCES "invoices"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_reversals" ADD CONSTRAINT "payment_reversals_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_reversals" ADD CONSTRAINT "payment_reversals_school_id_payment_id_fkey" FOREIGN KEY ("school_id", "payment_id") REFERENCES "payments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_reversals" ADD CONSTRAINT "payment_reversals_school_id_cash_session_id_fkey" FOREIGN KEY ("school_id", "cash_session_id") REFERENCES "cash_sessions"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_school_id_payment_id_fkey" FOREIGN KEY ("school_id", "payment_id") REFERENCES "payments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_school_id_method_id_fkey" FOREIGN KEY ("school_id", "method_id") REFERENCES "payment_methods"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_school_id_cash_session_id_fkey" FOREIGN KEY ("school_id", "cash_session_id") REFERENCES "cash_sessions"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_school_id_category_id_fkey" FOREIGN KEY ("school_id", "category_id") REFERENCES "expense_categories"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_school_id_method_id_fkey" FOREIGN KEY ("school_id", "method_id") REFERENCES "payment_methods"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_files" ADD CONSTRAINT "expense_files_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_files" ADD CONSTRAINT "expense_files_school_id_expense_id_fkey" FOREIGN KEY ("school_id", "expense_id") REFERENCES "expenses"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Value rules ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE "finance_settings"
  ADD CONSTRAINT "finance_settings_limits_chk" CHECK (
    (offline_payment_limit IS NULL OR offline_payment_limit > 0) AND
    (offline_daily_limit IS NULL OR offline_daily_limit > 0) AND
    (expense_approval_threshold IS NULL OR expense_approval_threshold >= 0));
ALTER TABLE "fee_categories"
  ADD CONSTRAINT "fee_categories_kind_chk" CHECK (kind IN ('TUITION', 'ADMISSION', 'REGISTRATION', 'EXAMINATION', 'TRANSPORT', 'LIBRARY', 'OTHER'));
ALTER TABLE "fee_structures"
  ADD CONSTRAINT "fee_structures_amount_chk" CHECK (amount > 0),
  ADD CONSTRAINT "fee_structures_target_chk" CHECK (grade_level_id IS NULL OR class_id IS NULL);
ALTER TABLE "student_adjustments"
  ADD CONSTRAINT "student_adjustments_kind_chk"   CHECK (kind IN ('DISCOUNT', 'SCHOLARSHIP', 'WAIVER', 'CHARGE')),
  ADD CONSTRAINT "student_adjustments_method_chk" CHECK (method IN ('PERCENT', 'AMOUNT')),
  ADD CONSTRAINT "student_adjustments_value_chk"  CHECK (value > 0 AND (method <> 'PERCENT' OR value <= 100)),
  -- An extra charge is an amount of a named category.
  ADD CONSTRAINT "student_adjustments_charge_chk" CHECK (kind <> 'CHARGE' OR (method = 'AMOUNT' AND fee_category_id IS NOT NULL));
ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_status_chk"  CHECK (status IN ('ISSUED', 'CANCELLED')),
  ADD CONSTRAINT "invoices_balance_chk" CHECK (paid_amount >= 0 AND total_amount >= 0 AND paid_amount <= total_amount),
  ADD CONSTRAINT "invoices_due_chk"     CHECK (due_date >= issue_date);
ALTER TABLE "invoice_lines"
  ADD CONSTRAINT "invoice_lines_type_chk"   CHECK (line_type IN ('FEE', 'DISCOUNT', 'SCHOLARSHIP', 'WAIVER')),
  ADD CONSTRAINT "invoice_lines_amount_chk" CHECK (amount > 0);
ALTER TABLE "payment_methods"
  ADD CONSTRAINT "payment_methods_kind_chk" CHECK (kind IN ('CASH', 'BANK', 'MOBILE_MONEY', 'OTHER'));
ALTER TABLE "cash_sessions"
  ADD CONSTRAINT "cash_sessions_float_chk" CHECK (opening_float >= 0),
  ADD CONSTRAINT "cash_sessions_close_chk" CHECK ((closed_at IS NULL) = (counted_amount IS NULL) AND (closed_at IS NULL) = (expected_amount IS NULL));
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_amount_chk"  CHECK (amount > 0),
  ADD CONSTRAINT "payments_status_chk"  CHECK (status IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'REJECTED', 'REVERSED')),
  ADD CONSTRAINT "payments_source_chk"  CHECK (source IN ('ONLINE', 'OFFLINE')),
  -- No payment provider is integrated. A later migration may allow 'PROVIDER_VERIFIED'.
  ADD CONSTRAINT "payments_verify_chk"  CHECK (verification = 'MANUAL'),
  ADD CONSTRAINT "payments_receipt_chk" CHECK ((receipt_number IS NOT NULL) = (status IN ('CONFIRMED', 'REVERSED')));
ALTER TABLE "payment_allocations"
  ADD CONSTRAINT "payment_allocations_amount_chk" CHECK (amount <> 0);
ALTER TABLE "refunds"
  ADD CONSTRAINT "refunds_amount_chk" CHECK (amount > 0);
ALTER TABLE "expenses"
  ADD CONSTRAINT "expenses_amount_chk" CHECK (amount > 0),
  ADD CONSTRAINT "expenses_status_chk" CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'VOID'));

-- One live payment per external reference and method; a rejected or reversed entry frees it.
CREATE UNIQUE INDEX "payments_reference_key" ON "payments"(school_id, method_id, lower(reference))
  WHERE reference IS NOT NULL AND status IN ('PENDING_CONFIRMATION', 'CONFIRMED');
-- One open till per user.
CREATE UNIQUE INDEX "cash_sessions_open_key" ON "cash_sessions"(school_id, user_id) WHERE closed_at IS NULL;
-- One current price per fee category, period and target.
CREATE UNIQUE INDEX "fee_structures_target_key" ON "fee_structures"(
  school_id, academic_year_id, fee_category_id,
  COALESCE(term_id, '00000000-0000-0000-0000-000000000000'),
  COALESCE(grade_level_id, '00000000-0000-0000-0000-000000000000'),
  COALESCE(class_id, '00000000-0000-0000-0000-000000000000')
) WHERE archived_at IS NULL;

-- ── Standard triggers ────────────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['finance_settings', 'fee_categories', 'fee_structures', 'student_adjustments', 'invoices',
      'invoice_lines', 'payment_methods', 'cash_sessions', 'payments', 'payment_allocations', 'payment_reversals',
      'refunds', 'expense_categories', 'expenses', 'expense_files'] LOOP
    IF t NOT IN ('invoice_lines', 'payment_allocations', 'payment_reversals', 'refunds') THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_row_version()', t || '_row_version', t);
    END IF;
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION trg_school_id_immutable()', t || '_school_id_immutable', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
  -- Devices download these.
  FOREACH t IN ARRAY ARRAY['finance_settings', 'payment_methods', 'payments'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_change_log()', t || '_change_log', t);
  END LOOP;
END $$;

-- ── History is append-only ───────────────────────────────────────────────────────────────────
CREATE FUNCTION trg_finance_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'financial records cannot be % (record a reversal or adjustment instead)',
    CASE TG_OP WHEN 'DELETE' THEN 'deleted' ELSE 'changed' END USING ERRCODE = 'check_violation';
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoice_lines', 'payment_allocations', 'payment_reversals', 'refunds'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_finance_no_change()', t || '_immutable', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['finance_settings', 'fee_categories', 'fee_structures', 'student_adjustments', 'invoices',
      'payment_methods', 'cash_sessions', 'payments', 'expenses'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_finance_no_change()', t || '_no_delete', t);
  END LOOP;
END $$;

CREATE TRIGGER "fee_structures_fixed" BEFORE UPDATE ON "fee_structures" FOR EACH ROW
  EXECUTE FUNCTION trg_fixed_columns('academic_year_id', 'term_id', 'grade_level_id', 'class_id', 'fee_category_id');
CREATE TRIGGER "student_adjustments_fixed" BEFORE UPDATE ON "student_adjustments" FOR EACH ROW
  EXECUTE FUNCTION trg_fixed_columns('student_id', 'academic_year_id', 'fee_category_id', 'kind', 'method', 'value', 'reason');
CREATE TRIGGER "invoices_fixed" BEFORE UPDATE ON "invoices" FOR EACH ROW
  EXECUTE FUNCTION trg_fixed_columns('student_id', 'academic_year_id', 'term_id', 'number', 'currency', 'issue_date');
CREATE TRIGGER "payments_fixed" BEFORE UPDATE ON "payments" FOR EACH ROW
  EXECUTE FUNCTION trg_fixed_columns('student_id', 'method_id', 'amount', 'currency', 'paid_on', 'reference', 'payer_name',
    'idempotency_key', 'provisional_ref', 'source', 'verification', 'received_by_id');

-- ── Invoices: totals belong to the database ──────────────────────────────────────────────────
CREATE FUNCTION trg_invoice_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.total_amount <> 0 OR NEW.paid_amount <> 0 OR NEW.status <> 'ISSUED' THEN
      RAISE EXCEPTION 'an invoice starts empty' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- Depth 1 means a direct statement; totals only move through lines and allocations.
  IF pg_trigger_depth() < 2 AND (NEW.total_amount <> OLD.total_amount OR NEW.paid_amount <> OLD.paid_amount) THEN
    RAISE EXCEPTION 'invoice totals are calculated from its lines and allocations' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'a cancelled invoice cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'CANCELLED' AND OLD.paid_amount <> 0 THEN
    RAISE EXCEPTION 'an invoice with payments cannot be cancelled' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "invoices_rules" BEFORE INSERT OR UPDATE ON "invoices"
  FOR EACH ROW EXECUTE FUNCTION trg_invoice_rules();

CREATE FUNCTION trg_invoice_line_total() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE invoices
     SET total_amount = total_amount + CASE NEW.line_type WHEN 'FEE' THEN NEW.amount ELSE -NEW.amount END
   WHERE school_id = NEW.school_id AND id = NEW.invoice_id AND status = 'ISSUED';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a cancelled invoice cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "invoice_lines_total" AFTER INSERT ON "invoice_lines"
  FOR EACH ROW EXECUTE FUNCTION trg_invoice_line_total();

-- ── Payments: forward-only life cycle ────────────────────────────────────────────────────────
CREATE FUNCTION trg_payment_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('PENDING_CONFIRMATION', 'CONFIRMED') THEN
      RAISE EXCEPTION 'a payment starts pending or confirmed' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('REJECTED', 'REVERSED') THEN
    RAISE EXCEPTION 'this payment can no longer change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'CONFIRMED' THEN
    IF NEW.status <> 'REVERSED' OR NEW.receipt_number IS DISTINCT FROM OLD.receipt_number
       OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at OR NEW.cash_session_id IS DISTINCT FROM OLD.cash_session_id
       OR NOT EXISTS (SELECT 1 FROM payment_reversals r WHERE r.school_id = OLD.school_id AND r.payment_id = OLD.id) THEN
      RAISE EXCEPTION 'a confirmed payment can only be reversed' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.status = 'REVERSED' THEN
    RAISE EXCEPTION 'only a confirmed payment can be reversed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "payments_rules" BEFORE INSERT OR UPDATE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION trg_payment_rules();

-- ── Allocations: never more than was paid, never more than is owed ───────────────────────────
-- A negative row releases money from an invoice back to the payment's unallocated credit.
CREATE FUNCTION trg_allocation_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record; i record; used numeric; refunded numeric; here numeric;
BEGIN
  SELECT amount, status, student_id, currency INTO p FROM payments
   WHERE school_id = NEW.school_id AND id = NEW.payment_id FOR UPDATE;
  SELECT student_id, currency, status INTO i FROM invoices
   WHERE school_id = NEW.school_id AND id = NEW.invoice_id FOR UPDATE;
  IF p.status <> 'CONFIRMED' THEN
    RAISE EXCEPTION 'only a confirmed payment can be allocated' USING ERRCODE = 'check_violation';
  END IF;
  IF i.student_id <> p.student_id OR i.currency <> p.currency THEN
    RAISE EXCEPTION 'the invoice belongs to another student or currency' USING ERRCODE = 'check_violation';
  END IF;
  IF i.status <> 'ISSUED' THEN
    RAISE EXCEPTION 'the invoice is cancelled' USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(SUM(amount), 0), COALESCE(SUM(amount) FILTER (WHERE invoice_id = NEW.invoice_id), 0)
    INTO used, here FROM payment_allocations WHERE school_id = NEW.school_id AND payment_id = NEW.payment_id;
  SELECT COALESCE(SUM(amount), 0) INTO refunded FROM refunds WHERE school_id = NEW.school_id AND payment_id = NEW.payment_id;
  IF used + NEW.amount + refunded > p.amount THEN
    RAISE EXCEPTION 'more than the unallocated amount of the payment' USING ERRCODE = 'check_violation';
  END IF;
  IF here + NEW.amount < 0 THEN
    RAISE EXCEPTION 'more than this payment holds on the invoice' USING ERRCODE = 'check_violation';
  END IF;
  -- invoices_balance_chk refuses paying more than the invoice total.
  UPDATE invoices SET paid_amount = paid_amount + NEW.amount WHERE school_id = NEW.school_id AND id = NEW.invoice_id;
  RETURN NEW;
END $$;
CREATE TRIGGER "payment_allocations_rules" BEFORE INSERT ON "payment_allocations"
  FOR EACH ROW EXECUTE FUNCTION trg_allocation_rules();

CREATE FUNCTION trg_refund_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record; used numeric; refunded numeric;
BEGIN
  SELECT amount, status INTO p FROM payments WHERE school_id = NEW.school_id AND id = NEW.payment_id FOR UPDATE;
  SELECT COALESCE(SUM(amount), 0) INTO used FROM payment_allocations WHERE school_id = NEW.school_id AND payment_id = NEW.payment_id;
  SELECT COALESCE(SUM(amount), 0) INTO refunded FROM refunds WHERE school_id = NEW.school_id AND payment_id = NEW.payment_id;
  IF p.status <> 'CONFIRMED' OR used + refunded + NEW.amount > p.amount THEN
    RAISE EXCEPTION 'only the unallocated part of a confirmed payment can be refunded' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "refunds_rules" BEFORE INSERT ON "refunds"
  FOR EACH ROW EXECUTE FUNCTION trg_refund_rules();

-- A reversal releases every allocation, then marks the payment. Nothing is removed.
CREATE FUNCTION trg_reversal_apply() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  PERFORM 1 FROM payments WHERE school_id = NEW.school_id AND id = NEW.payment_id AND status = 'CONFIRMED' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only a confirmed payment can be reversed' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM refunds WHERE school_id = NEW.school_id AND payment_id = NEW.payment_id) THEN
    RAISE EXCEPTION 'part of this payment was refunded, so it cannot be reversed' USING ERRCODE = 'check_violation';
  END IF;
  FOR a IN SELECT invoice_id, SUM(amount) AS amount FROM payment_allocations
            WHERE school_id = NEW.school_id AND payment_id = NEW.payment_id GROUP BY invoice_id HAVING SUM(amount) <> 0 LOOP
    INSERT INTO payment_allocations (school_id, payment_id, invoice_id, amount, reason, created_by_id)
    VALUES (NEW.school_id, NEW.payment_id, a.invoice_id, -a.amount, 'Payment reversed', NEW.reversed_by_id);
  END LOOP;
  UPDATE payments SET status = 'REVERSED' WHERE school_id = NEW.school_id AND id = NEW.payment_id;
  RETURN NEW;
END $$;
CREATE TRIGGER "payment_reversals_apply" AFTER INSERT ON "payment_reversals"
  FOR EACH ROW EXECUTE FUNCTION trg_reversal_apply();

CREATE FUNCTION trg_cash_session_closed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a closed cash session cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "cash_sessions_closed" BEFORE UPDATE ON "cash_sessions"
  FOR EACH ROW EXECUTE FUNCTION trg_cash_session_closed();

CREATE FUNCTION trg_expense_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('PENDING', 'APPROVED') THEN
      RAISE EXCEPTION 'an expense starts pending or approved' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT ((OLD.status = 'PENDING' AND NEW.status IN ('PENDING', 'APPROVED', 'REJECTED'))
       OR (OLD.status = 'APPROVED' AND NEW.status = 'VOID')) THEN
    RAISE EXCEPTION 'an expense cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'PENDING' AND (NEW.amount <> OLD.amount OR NEW.category_id <> OLD.category_id
       OR NEW.method_id <> OLD.method_id OR NEW.spent_on <> OLD.spent_on OR NEW.payee <> OLD.payee) THEN
    RAISE EXCEPTION 'an approved expense cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'PENDING' AND NEW.status = 'APPROVED' AND NEW.decided_by_id = NEW.created_by_id THEN
    RAISE EXCEPTION 'someone else must approve this expense' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "expenses_rules" BEFORE INSERT OR UPDATE ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION trg_expense_rules();
