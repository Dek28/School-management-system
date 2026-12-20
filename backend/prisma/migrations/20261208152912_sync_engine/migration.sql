-- CreateTable
CREATE TABLE "processed_operations" (
    "operation_id" UUID NOT NULL,
    "school_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "entity_type" VARCHAR(60) NOT NULL,
    "entity_id" UUID NOT NULL,
    "op_type" VARCHAR(10) NOT NULL,
    "status" VARCHAR(12) NOT NULL,
    "result" JSONB NOT NULL,
    "processed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_operations_pkey" PRIMARY KEY ("school_id","operation_id")
);

-- CreateTable
CREATE TABLE "sync_conflicts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "operation_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "entity_type" VARCHAR(60) NOT NULL,
    "entity_id" UUID NOT NULL,
    "op_type" VARCHAR(10) NOT NULL,
    "reason" VARCHAR(40) NOT NULL,
    "base_version" INTEGER,
    "server_version" INTEGER,
    "client_payload" JSONB NOT NULL,
    "server_record" JSONB,
    "status" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
    "resolution" VARCHAR(10),
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sync_conflicts_pkey" PRIMARY KEY ("school_id","id")
);

-- CreateTable
CREATE TABLE "sync_test_notes" (
    "id" UUID NOT NULL,
    "school_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_test_notes_pkey" PRIMARY KEY ("school_id","id")
);

-- CreateIndex
CREATE INDEX "processed_operations_school_id_entity_type_entity_id_idx" ON "processed_operations"("school_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "sync_conflicts_school_id_status_idx" ON "sync_conflicts"("school_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sync_conflicts_school_id_operation_id_key" ON "sync_conflicts"("school_id", "operation_id");

-- CreateIndex
CREATE INDEX "sync_test_notes_school_id_membership_id_idx" ON "sync_test_notes"("school_id", "membership_id");

-- AddForeignKey
ALTER TABLE "processed_operations" ADD CONSTRAINT "processed_operations_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processed_operations" ADD CONSTRAINT "processed_operations_school_id_membership_id_fkey" FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_conflicts" ADD CONSTRAINT "sync_conflicts_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_conflicts" ADD CONSTRAINT "sync_conflicts_school_id_membership_id_fkey" FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_test_notes" ADD CONSTRAINT "sync_test_notes_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_test_notes" ADD CONSTRAINT "sync_test_notes_school_id_membership_id_fkey" FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written: integrity, change feed and tenant isolation ─────────────────────────────
ALTER TABLE "processed_operations"
  ADD CONSTRAINT "processed_operations_op_type_chk" CHECK (op_type IN ('CREATE', 'UPDATE', 'ARCHIVE', 'DELETE')),
  ADD CONSTRAINT "processed_operations_status_chk"  CHECK (status IN ('APPLIED', 'CONFLICT', 'REJECTED'));

ALTER TABLE "sync_conflicts"
  ADD CONSTRAINT "sync_conflicts_op_type_chk"    CHECK (op_type IN ('CREATE', 'UPDATE', 'ARCHIVE', 'DELETE')),
  ADD CONSTRAINT "sync_conflicts_status_chk"     CHECK (status IN ('OPEN', 'RESOLVED')),
  ADD CONSTRAINT "sync_conflicts_resolution_chk" CHECK (resolution IS NULL OR resolution IN ('SERVER', 'CLIENT', 'MERGED')),
  ADD CONSTRAINT "sync_conflicts_resolved_chk"   CHECK ((status = 'RESOLVED') = (resolution IS NOT NULL AND resolved_at IS NOT NULL)),
  ADD CONSTRAINT "sync_conflicts_version_chk"    CHECK (version >= 1);

ALTER TABLE "sync_test_notes"
  ADD CONSTRAINT "sync_test_notes_text_chk"    CHECK (length(btrim(text)) > 0),
  ADD CONSTRAINT "sync_test_notes_version_chk" CHECK (version >= 1);

-- Conflicts have no updated_at, so they get their own version bump. Only the review fields may
-- change: what was submitted and what the server held stay as evidence.
CREATE FUNCTION trg_sync_conflict_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.school_id, NEW.operation_id, NEW.device_id, NEW.membership_id, NEW.entity_type,
      NEW.entity_id, NEW.op_type, NEW.reason, NEW.base_version, NEW.server_version,
      NEW.client_payload, NEW.server_record, NEW.created_at)
     IS DISTINCT FROM
     (OLD.school_id, OLD.operation_id, OLD.device_id, OLD.membership_id, OLD.entity_type,
      OLD.entity_id, OLD.op_type, OLD.reason, OLD.base_version, OLD.server_version,
      OLD.client_payload, OLD.server_record, OLD.created_at) THEN
    RAISE EXCEPTION 'sync_conflicts evidence is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'RESOLVED' THEN
    RAISE EXCEPTION 'resolved conflicts cannot change' USING ERRCODE = 'check_violation';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER sync_conflicts_update BEFORE UPDATE ON "sync_conflicts"
  FOR EACH ROW EXECUTE FUNCTION trg_sync_conflict_update();

-- Test notes behave like every synced school table: version + updated_at, fixed school and
-- owner, and every change written to the change feed.
CREATE TRIGGER sync_test_notes_row_version BEFORE UPDATE ON "sync_test_notes"
  FOR EACH ROW EXECUTE FUNCTION trg_row_version();
CREATE TRIGGER sync_test_notes_school_id_immutable BEFORE UPDATE ON "sync_test_notes"
  FOR EACH ROW EXECUTE FUNCTION trg_school_id_immutable();
CREATE FUNCTION trg_membership_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.membership_id IS DISTINCT FROM OLD.membership_id THEN
    RAISE EXCEPTION '%.membership_id is immutable', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sync_test_notes_membership_immutable BEFORE UPDATE ON "sync_test_notes"
  FOR EACH ROW EXECUTE FUNCTION trg_membership_immutable();
CREATE TRIGGER sync_test_notes_change_log AFTER INSERT OR UPDATE OR DELETE ON "sync_test_notes"
  FOR EACH ROW EXECUTE FUNCTION trg_change_log();

-- The idempotency ledger and the conflict record cannot be rewritten after the fact.
CREATE TRIGGER processed_operations_append_only BEFORE UPDATE OR DELETE ON "processed_operations"
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['processed_operations', 'sync_conflicts', 'sync_test_notes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
END $$;
