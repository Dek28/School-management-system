-- Phase 17: job positions, leave and payroll. Approved payroll cannot be rewritten and
-- money paid never exceeds what a payslip owes.

CREATE TABLE "hr_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "weekend_days" VARCHAR(13) NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hr_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_settings_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "hr_settings_school_id_id_key" ON "hr_settings"("school_id", "id");
CREATE UNIQUE INDEX "hr_settings_school_id_key" ON "hr_settings"("school_id");

CREATE TABLE "job_positions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "department_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "job_positions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "job_positions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "job_positions_school_id_id_key" ON "job_positions"("school_id", "id");
CREATE UNIQUE INDEX "job_positions_school_id_title_key" ON "job_positions"("school_id", "title");

CREATE TABLE "leave_types" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "annual_days" INTEGER,
    "paid" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leave_types_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "leave_types_school_id_id_key" ON "leave_types"("school_id", "id");
CREATE UNIQUE INDEX "leave_types_school_id_name_key" ON "leave_types"("school_id", "name");

CREATE TABLE "leave_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "days" INTEGER NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "reason" VARCHAR(300),
    "decision_note" VARCHAR(300),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "requested_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leave_requests_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "leave_requests_school_id_id_key" ON "leave_requests"("school_id", "id");
CREATE INDEX "leave_requests_school_id_staff_id_start_date_idx" ON "leave_requests"("school_id", "staff_id", "start_date");

CREATE TABLE "leave_adjustments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "days" INTEGER NOT NULL,
    "reason" VARCHAR(200) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "leave_adjustments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leave_adjustments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "leave_adjustments_school_id_id_key" ON "leave_adjustments"("school_id", "id");

CREATE TABLE "pay_components" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "method" VARCHAR(16) NOT NULL,
    "value" NUMERIC(14,2) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pay_components_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pay_components_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pay_components_school_id_id_key" ON "pay_components"("school_id", "id");
CREATE UNIQUE INDEX "pay_components_school_id_name_key" ON "pay_components"("school_id", "name");

CREATE TABLE "salary_structures" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "items" JSONB NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "salary_structures_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "salary_structures_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "salary_structures_school_id_id_key" ON "salary_structures"("school_id", "id");
CREATE UNIQUE INDEX "salary_structures_school_id_name_key" ON "salary_structures"("school_id", "name");

CREATE TABLE "staff_salaries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "structure_id" UUID,
    "basic" NUMERIC(14,2) NOT NULL,
    "effective_from" DATE NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "staff_salaries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staff_salaries_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "staff_salaries_school_id_id_key" ON "staff_salaries"("school_id", "id");
CREATE UNIQUE INDEX "staff_salaries_school_id_staff_id_effective_from_key" ON "staff_salaries"("school_id", "staff_id", "effective_from");

CREATE TABLE "payroll_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
    "calculated_by_id" UUID NOT NULL,
    "calculated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "finalized_by_id" UUID,
    "finalized_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payroll_runs_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "payroll_runs_school_id_id_key" ON "payroll_runs"("school_id", "id");

CREATE TABLE "payroll_inputs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "amount" NUMERIC(14,2) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payroll_inputs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payroll_inputs_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "payroll_inputs_school_id_id_key" ON "payroll_inputs"("school_id", "id");

CREATE TABLE "payslips" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "employee_no" VARCHAR(30) NOT NULL,
    "staff_name" VARCHAR(200) NOT NULL,
    "department" VARCHAR(100),
    "basic" NUMERIC(14,2) NOT NULL,
    "allowances" NUMERIC(14,2) NOT NULL,
    "deductions" NUMERIC(14,2) NOT NULL,
    "net" NUMERIC(14,2) NOT NULL,
    "lines" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payslips_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "payslips_school_id_id_key" ON "payslips"("school_id", "id");
CREATE UNIQUE INDEX "payslips_school_id_run_id_staff_id_key" ON "payslips"("school_id", "run_id", "staff_id");

CREATE TABLE "salary_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "payslip_id" UUID NOT NULL,
    "amount" NUMERIC(14,2) NOT NULL,
    "method" VARCHAR(12) NOT NULL,
    "reference" VARCHAR(80),
    "reason" VARCHAR(200),
    "paid_on" DATE NOT NULL,
    "recorded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "salary_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "salary_payments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "salary_payments_school_id_id_key" ON "salary_payments"("school_id", "id");
CREATE INDEX "salary_payments_school_id_payslip_id_idx" ON "salary_payments"("school_id", "payslip_id");

ALTER TABLE "job_positions" ADD CONSTRAINT "job_positions_school_id_department_id_fkey" FOREIGN KEY ("school_id", "department_id") REFERENCES "departments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_school_id_leave_type_id_fkey" FOREIGN KEY ("school_id", "leave_type_id") REFERENCES "leave_types"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_adjustments" ADD CONSTRAINT "leave_adjustments_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_adjustments" ADD CONSTRAINT "leave_adjustments_school_id_leave_type_id_fkey" FOREIGN KEY ("school_id", "leave_type_id") REFERENCES "leave_types"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "staff_salaries" ADD CONSTRAINT "staff_salaries_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "staff_salaries" ADD CONSTRAINT "staff_salaries_school_id_structure_id_fkey" FOREIGN KEY ("school_id", "structure_id") REFERENCES "salary_structures"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_inputs" ADD CONSTRAINT "payroll_inputs_school_id_run_id_fkey" FOREIGN KEY ("school_id", "run_id") REFERENCES "payroll_runs"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_inputs" ADD CONSTRAINT "payroll_inputs_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_school_id_run_id_fkey" FOREIGN KEY ("school_id", "run_id") REFERENCES "payroll_runs"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_school_id_payslip_id_fkey" FOREIGN KEY ("school_id", "payslip_id") REFERENCES "payslips"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "staff_members" ADD COLUMN "position_id" UUID;
ALTER TABLE "staff_members" ADD CONSTRAINT "staff_members_school_id_position_id_fkey" FOREIGN KEY ("school_id", "position_id")
  REFERENCES "job_positions"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_values" CHECK (annual_days IS NULL OR annual_days BETWEEN 0 AND 366);
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_values" CHECK (
  end_date >= start_date AND days >= 1 AND status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'));
ALTER TABLE "pay_components" ADD CONSTRAINT "pay_components_values" CHECK (
  kind IN ('ALLOWANCE', 'DEDUCTION') AND method IN ('FIXED', 'PERCENT_OF_BASIC') AND value >= 0
  AND (method <> 'PERCENT_OF_BASIC' OR value <= 100));
ALTER TABLE "staff_salaries" ADD CONSTRAINT "staff_salaries_values" CHECK (basic >= 0);
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_values" CHECK (
  period_end >= period_start AND status IN ('DRAFT', 'APPROVED', 'FINALIZED', 'CANCELLED')
  AND (status NOT IN ('APPROVED', 'FINALIZED') OR (approved_by_id IS NOT NULL AND approved_by_id <> calculated_by_id))
  AND (status <> 'FINALIZED' OR finalized_by_id IS NOT NULL));
-- One live payroll per period.
CREATE UNIQUE INDEX "payroll_runs_period_key" ON "payroll_runs"("school_id", "period_start") WHERE status <> 'CANCELLED';
ALTER TABLE "payroll_inputs" ADD CONSTRAINT "payroll_inputs_values" CHECK (kind IN ('ALLOWANCE', 'DEDUCTION') AND amount > 0);
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_values" CHECK (
  basic >= 0 AND allowances >= 0 AND deductions >= 0 AND net >= 0 AND net = basic + allowances - deductions);
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_values" CHECK (
  amount <> 0 AND method IN ('CASH', 'BANK', 'MOBILE_MONEY', 'OTHER') AND (amount > 0 OR reason IS NOT NULL));

CREATE FUNCTION trg_payroll_run_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('FINALIZED', 'CANCELLED') THEN
    RAISE EXCEPTION 'A % payroll cannot be changed', lower(OLD.status) USING ERRCODE = '23514';
  END IF;
  IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN
     (('DRAFT', 'APPROVED'), ('DRAFT', 'CANCELLED'), ('APPROVED', 'DRAFT'), ('APPROVED', 'FINALIZED')) THEN
    RAISE EXCEPTION 'Payroll cannot go from % to %', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "payroll_runs_guard" BEFORE UPDATE ON "payroll_runs" FOR EACH ROW EXECUTE FUNCTION trg_payroll_run_guard();
CREATE TRIGGER "payroll_runs_fixed" BEFORE UPDATE ON "payroll_runs"
  FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('period_start', 'period_end', 'currency');

-- Payslips and one-off items change only while their payroll is a draft.
CREATE FUNCTION trg_payroll_draft_only() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rec record; current_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN rec := OLD; ELSE rec := NEW; END IF;
  SELECT status INTO current_status FROM payroll_runs WHERE school_id = rec.school_id AND id = rec.run_id FOR UPDATE;
  IF TG_OP = 'UPDATE' OR current_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION '% can be changed only by recalculating a draft payroll', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  RETURN rec;
END $$;
CREATE TRIGGER "payslips_guard" BEFORE INSERT OR UPDATE OR DELETE ON "payslips" FOR EACH ROW EXECUTE FUNCTION trg_payroll_draft_only();
CREATE TRIGGER "payroll_inputs_guard" BEFORE INSERT OR UPDATE OR DELETE ON "payroll_inputs" FOR EACH ROW EXECUTE FUNCTION trg_payroll_draft_only();

CREATE FUNCTION trg_salary_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owed numeric; paid numeric; current_status text;
BEGIN
  SELECT s.net, r.status INTO owed, current_status FROM payslips s
    JOIN payroll_runs r ON r.school_id = s.school_id AND r.id = s.run_id
   WHERE s.school_id = NEW.school_id AND s.id = NEW.payslip_id;
  PERFORM pg_advisory_xact_lock(hashtext('payslip:' || NEW.payslip_id::text));
  SELECT coalesce(sum(amount), 0) INTO paid FROM salary_payments WHERE school_id = NEW.school_id AND payslip_id = NEW.payslip_id;
  IF current_status IS DISTINCT FROM 'FINALIZED' THEN
    RAISE EXCEPTION 'Only finalised payroll can be paid' USING ERRCODE = '23514';
  END IF;
  IF paid + NEW.amount < 0 OR paid + NEW.amount > owed THEN
    RAISE EXCEPTION 'Payments must stay between zero and the net pay' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "salary_payments_guard" BEFORE INSERT ON "salary_payments" FOR EACH ROW EXECUTE FUNCTION trg_salary_payment_guard();

-- Histories that are only ever added to.
CREATE TRIGGER "salary_payments_append_only" BEFORE UPDATE OR DELETE ON "salary_payments" FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER "staff_salaries_append_only" BEFORE UPDATE OR DELETE ON "staff_salaries" FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER "leave_adjustments_append_only" BEFORE UPDATE OR DELETE ON "leave_adjustments" FOR EACH ROW EXECUTE FUNCTION trg_append_only();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_settings', 'job_positions', 'leave_types', 'leave_requests', 'leave_adjustments', 'pay_components', 'salary_structures', 'staff_salaries', 'payroll_runs', 'payroll_inputs', 'payslips', 'salary_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
END $$;
