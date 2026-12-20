-- CreateTable
CREATE TABLE "registered_devices" (
    "id" UUID NOT NULL,
    "school_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "label" VARCHAR(120),
    "user_agent" VARCHAR(400),
    "registered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "grant_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by" UUID,

    CONSTRAINT "registered_devices_pkey" PRIMARY KEY ("school_id","id")
);

-- CreateIndex
CREATE INDEX "registered_devices_school_id_membership_id_idx" ON "registered_devices"("school_id", "membership_id");

-- AddForeignKey
ALTER TABLE "registered_devices" ADD CONSTRAINT "registered_devices_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registered_devices" ADD CONSTRAINT "registered_devices_school_id_membership_id_fkey" FOREIGN KEY ("school_id", "membership_id") REFERENCES "school_memberships"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written: integrity and tenant isolation (same rules as other school-owned tables) ──
ALTER TABLE "registered_devices"
  ADD CONSTRAINT "registered_devices_grant_after_registration"
  CHECK ("grant_expires_at" > "registered_at");

-- school_id is immutable; a device also never moves to another membership.
CREATE TRIGGER registered_devices_school_id_immutable BEFORE UPDATE ON "registered_devices"
  FOR EACH ROW EXECUTE FUNCTION trg_school_id_immutable();

CREATE FUNCTION trg_device_membership_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.membership_id IS DISTINCT FROM OLD.membership_id THEN
    RAISE EXCEPTION 'registered_devices.membership_id is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER registered_devices_membership_immutable BEFORE UPDATE ON "registered_devices"
  FOR EACH ROW EXECUTE FUNCTION trg_device_membership_immutable();

ALTER TABLE "registered_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "registered_devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "registered_devices"
  USING (school_id = app_current_school_id())
  WITH CHECK (school_id = app_current_school_id());
