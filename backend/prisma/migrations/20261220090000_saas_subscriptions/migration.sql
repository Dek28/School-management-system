-- Phase 20: plans, subscriptions, billing, platform settings, support and plan limits.

CREATE TABLE subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(30) NOT NULL UNIQUE,
  name varchar(80) NOT NULL,
  price_monthly numeric(12,2) NOT NULL DEFAULT 0 CHECK (price_monthly >= 0),
  price_annual numeric(12,2) NOT NULL DEFAULT 0 CHECK (price_annual >= 0),
  currency char(3) NOT NULL DEFAULT 'USD',
  trial_days integer NOT NULL DEFAULT 30 CHECK (trial_days BETWEEN 0 AND 365),
  grace_days integer NOT NULL DEFAULT 14 CHECK (grace_days BETWEEN 0 AND 180),
  student_limit integer CHECK (student_limit > 0),
  user_limit integer CHECK (user_limit > 0),
  storage_limit_mb integer CHECK (storage_limit_mb > 0),
  modules text[] NOT NULL,
  offline_enabled boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE platform_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  trial_plan_code varchar(30),
  support_email varchar(254),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE school_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL UNIQUE REFERENCES schools(id) ON DELETE RESTRICT,
  plan_id uuid NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  cycle varchar(8) NOT NULL CHECK (cycle IN ('TRIAL','MONTHLY','ANNUAL')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  student_limit integer CHECK (student_limit > 0),
  user_limit integer CHECK (user_limit > 0),
  storage_limit_mb integer CHECK (storage_limit_mb > 0),
  disabled_modules text[] NOT NULL DEFAULT '{}',
  offline_enabled boolean,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on)
);

CREATE SEQUENCE subscription_invoice_numbers;

CREATE TABLE subscription_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  number varchar(20) NOT NULL UNIQUE,
  plan_id uuid NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  cycle varchar(8) NOT NULL CHECK (cycle IN ('MONTHLY','ANNUAL')),
  period_start date NOT NULL,
  period_end date NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  currency char(3) NOT NULL,
  status varchar(4) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','PAID','VOID')),
  issued_on date NOT NULL DEFAULT CURRENT_DATE,
  UNIQUE (school_id, id)
);
CREATE UNIQUE INDEX subscription_invoices_one_open ON subscription_invoices (school_id) WHERE status = 'OPEN';

CREATE TABLE subscription_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method varchar(40) NOT NULL,
  reference varchar(100),
  paid_on date NOT NULL,
  recorded_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, invoice_id) REFERENCES subscription_invoices (school_id, id) ON DELETE RESTRICT
);

CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  subject varchar(150) NOT NULL,
  status varchar(8) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ANSWERED','CLOSED')),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (school_id, id)
);

CREATE TABLE support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  from_platform boolean NOT NULL,
  body varchar(4000) NOT NULL,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, ticket_id) REFERENCES support_tickets (school_id, id) ON DELETE RESTRICT
);

-- Platform code sets app.platform for its own transactions; school requests never do.
CREATE FUNCTION app_is_platform() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT COALESCE(current_setting('app.platform', true), '') = 'on' $$;

DO $$
DECLARE t text;
BEGIN
  -- Schools read these; only the platform writes them.
  FOREACH t IN ARRAY ARRAY['school_subscriptions','subscription_invoices','subscription_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY read_own ON %I FOR SELECT USING (school_id = app_current_school_id() OR app_is_platform())', t);
    EXECUTE format('CREATE POLICY platform_write ON %I FOR ALL USING (app_is_platform()) WITH CHECK (app_is_platform())', t);
  END LOOP;
  -- Both sides write support requests.
  FOREACH t IN ARRAY ARRAY['support_tickets','support_messages'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_or_platform ON %I USING (school_id = app_current_school_id() OR app_is_platform()) WITH CHECK (school_id = app_current_school_id() OR app_is_platform())', t);
  END LOOP;
END $$;

-- Plan limits are checked where the rows are written, so every path (forms, imports, sync) obeys them.
CREATE FUNCTION enforce_plan_limit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kind text := TG_ARGV[0];
  cap bigint;
  used bigint;
BEGIN
  -- Only rows that start counting are checked. (Nested so OLD is never read on INSERT.)
  IF kind = 'students' THEN
    IF NEW.status <> 'ACTIVE' THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' THEN
      IF OLD.status = 'ACTIVE' THEN RETURN NEW; END IF;
    END IF;
  ELSIF kind = 'users' THEN
    IF NEW.status = 'SUSPENDED' THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' THEN
      IF OLD.status <> 'SUSPENDED' THEN RETURN NEW; END IF;
    END IF;
  END IF;

  SELECT CASE kind
           WHEN 'students' THEN COALESCE(s.student_limit, p.student_limit)::bigint
           WHEN 'users' THEN COALESCE(s.user_limit, p.user_limit)::bigint
           ELSE COALESCE(s.storage_limit_mb, p.storage_limit_mb)::bigint * 1048576
         END
    INTO cap
    FROM school_subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
   WHERE s.school_id = NEW.school_id;
  IF cap IS NULL THEN
    RETURN NEW;
  END IF;

  -- One writer at a time per school and limit, so two requests cannot both take the last place.
  PERFORM pg_advisory_xact_lock(hashtext(NEW.school_id::text || kind));
  IF kind = 'students' THEN
    SELECT count(*) + 1 INTO used FROM students WHERE school_id = NEW.school_id AND status = 'ACTIVE';
  ELSIF kind = 'users' THEN
    SELECT count(*) + 1 INTO used FROM school_memberships WHERE school_id = NEW.school_id AND status <> 'SUSPENDED';
  ELSE
    SELECT NEW.size_bytes
         + COALESCE((SELECT sum(size_bytes) FROM student_files WHERE school_id = NEW.school_id), 0)
         + COALESCE((SELECT sum(size_bytes) FROM staff_files WHERE school_id = NEW.school_id), 0)
         + COALESCE((SELECT sum(size_bytes) FROM expense_files WHERE school_id = NEW.school_id), 0)
      INTO used;
  END IF;
  IF used > cap THEN
    RAISE EXCEPTION 'PLAN_LIMIT:%', kind;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER plan_limit BEFORE INSERT OR UPDATE OF status ON students
  FOR EACH ROW EXECUTE FUNCTION enforce_plan_limit('students');
CREATE TRIGGER plan_limit BEFORE INSERT OR UPDATE OF status ON school_memberships
  FOR EACH ROW EXECUTE FUNCTION enforce_plan_limit('users');
CREATE TRIGGER plan_limit BEFORE INSERT ON student_files
  FOR EACH ROW EXECUTE FUNCTION enforce_plan_limit('storage');
CREATE TRIGGER plan_limit BEFORE INSERT ON staff_files
  FOR EACH ROW EXECUTE FUNCTION enforce_plan_limit('storage');
CREATE TRIGGER plan_limit BEFORE INSERT ON expense_files
  FOR EACH ROW EXECUTE FUNCTION enforce_plan_limit('storage');
