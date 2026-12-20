-- Phase 18: inventory, assets and transport. Stock is only ever changed by a recorded movement.

CREATE TABLE "inventory_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inventory_categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_categories_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "inventory_categories_school_id_id_key" ON "inventory_categories"("school_id", "id");
CREATE UNIQUE INDEX "inventory_categories_school_id_name_key" ON "inventory_categories"("school_id", "name");

CREATE TABLE "suppliers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "phone" VARCHAR(30),
    "email" VARCHAR(200),
    "note" VARCHAR(300),
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "suppliers_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "suppliers_school_id_id_key" ON "suppliers"("school_id", "id");
CREATE UNIQUE INDEX "suppliers_school_id_name_key" ON "suppliers"("school_id", "name");

CREATE TABLE "inventory_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "category_id" UUID,
    "unit" VARCHAR(20) NOT NULL,
    "min_stock" INTEGER NOT NULL DEFAULT 0,
    "on_hand" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_items_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "inventory_items_school_id_id_key" ON "inventory_items"("school_id", "id");
CREATE UNIQUE INDEX "inventory_items_school_id_code_key" ON "inventory_items"("school_id", "code");

CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "supplier_id" UUID,
    "department_id" UUID,
    "staff_id" UUID,
    "unit_cost" NUMERIC(14,2),
    "reference" VARCHAR(80),
    "reason" VARCHAR(200),
    "on_date" DATE NOT NULL,
    "source" VARCHAR(7) NOT NULL DEFAULT 'ONLINE',
    "status" VARCHAR(8) NOT NULL DEFAULT 'POSTED',
    "hold_reason" VARCHAR(200),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_movements_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "stock_movements_school_id_id_key" ON "stock_movements"("school_id", "id");
CREATE INDEX "stock_movements_school_id_item_id_on_date_idx" ON "stock_movements"("school_id", "item_id", "on_date");

CREATE TABLE "asset_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_categories_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "asset_categories_school_id_id_key" ON "asset_categories"("school_id", "id");
CREATE UNIQUE INDEX "asset_categories_school_id_name_key" ON "asset_categories"("school_id", "name");

CREATE TABLE "assets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "asset_no" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "category_id" UUID,
    "serial_number" VARCHAR(80),
    "location" VARCHAR(120),
    "department_id" UUID,
    "custodian_id" UUID,
    "condition" VARCHAR(8) NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'IN_USE',
    "acquired_on" DATE,
    "cost" NUMERIC(14,2),
    "disposed_on" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "assets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "assets_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "assets_school_id_id_key" ON "assets"("school_id", "id");
CREATE UNIQUE INDEX "assets_school_id_asset_no_key" ON "assets"("school_id", "asset_no");

CREATE TABLE "asset_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "details" JSONB NOT NULL,
    "cost" NUMERIC(14,2),
    "on_date" DATE NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_events_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "asset_events_school_id_id_key" ON "asset_events"("school_id", "id");
CREATE INDEX "asset_events_school_id_asset_id_idx" ON "asset_events"("school_id", "asset_id");

CREATE TABLE "vehicles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "plate" VARCHAR(20) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vehicles_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "vehicles_school_id_id_key" ON "vehicles"("school_id", "id");
CREATE UNIQUE INDEX "vehicles_school_id_plate_key" ON "vehicles"("school_id", "plate");

CREATE TABLE "drivers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID,
    "name" VARCHAR(150) NOT NULL,
    "licence_no" VARCHAR(40) NOT NULL,
    "licence_expiry" DATE NOT NULL,
    "phone" VARCHAR(30),
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "drivers_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "drivers_school_id_id_key" ON "drivers"("school_id", "id");
CREATE UNIQUE INDEX "drivers_school_id_licence_no_key" ON "drivers"("school_id", "licence_no");

CREATE TABLE "transport_routes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "vehicle_id" UUID,
    "driver_id" UUID,
    "fee" NUMERIC(14,2) NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "transport_routes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "transport_routes_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "transport_routes_school_id_id_key" ON "transport_routes"("school_id", "id");
CREATE UNIQUE INDEX "transport_routes_school_id_name_key" ON "transport_routes"("school_id", "name");

CREATE TABLE "pickup_points" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "pickup_time" VARCHAR(5),
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pickup_points_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pickup_points_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pickup_points_school_id_id_key" ON "pickup_points"("school_id", "id");

CREATE TABLE "transport_assignments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "pickup_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "transport_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "transport_assignments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "transport_assignments_school_id_id_key" ON "transport_assignments"("school_id", "id");
CREATE INDEX "transport_assignments_school_id_route_id_idx" ON "transport_assignments"("school_id", "route_id");

CREATE TABLE "transport_charges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "invoice_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "transport_charges_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "transport_charges_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "transport_charges_school_id_id_key" ON "transport_charges"("school_id", "id");
CREATE UNIQUE INDEX "transport_charges_school_id_student_id_period_key" ON "transport_charges"("school_id", "student_id", "period");

CREATE TABLE "vehicle_services" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "due_on" DATE NOT NULL,
    "done_on" DATE,
    "cost" NUMERIC(14,2),
    "note" VARCHAR(300),
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "vehicle_services_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vehicle_services_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "vehicle_services_school_id_id_key" ON "vehicle_services"("school_id", "id");

ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_school_id_category_id_fkey" FOREIGN KEY ("school_id", "category_id") REFERENCES "inventory_categories"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_school_id_item_id_fkey" FOREIGN KEY ("school_id", "item_id") REFERENCES "inventory_items"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_school_id_supplier_id_fkey" FOREIGN KEY ("school_id", "supplier_id") REFERENCES "suppliers"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_school_id_department_id_fkey" FOREIGN KEY ("school_id", "department_id") REFERENCES "departments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_school_id_category_id_fkey" FOREIGN KEY ("school_id", "category_id") REFERENCES "asset_categories"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_school_id_department_id_fkey" FOREIGN KEY ("school_id", "department_id") REFERENCES "departments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_school_id_custodian_id_fkey" FOREIGN KEY ("school_id", "custodian_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asset_events" ADD CONSTRAINT "asset_events_school_id_asset_id_fkey" FOREIGN KEY ("school_id", "asset_id") REFERENCES "assets"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_school_id_staff_id_fkey" FOREIGN KEY ("school_id", "staff_id") REFERENCES "staff_members"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transport_routes" ADD CONSTRAINT "transport_routes_school_id_vehicle_id_fkey" FOREIGN KEY ("school_id", "vehicle_id") REFERENCES "vehicles"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transport_routes" ADD CONSTRAINT "transport_routes_school_id_driver_id_fkey" FOREIGN KEY ("school_id", "driver_id") REFERENCES "drivers"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pickup_points" ADD CONSTRAINT "pickup_points_school_id_route_id_fkey" FOREIGN KEY ("school_id", "route_id") REFERENCES "transport_routes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transport_assignments" ADD CONSTRAINT "transport_assignments_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transport_assignments" ADD CONSTRAINT "transport_assignments_school_id_route_id_fkey" FOREIGN KEY ("school_id", "route_id") REFERENCES "transport_routes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transport_assignments" ADD CONSTRAINT "transport_assignments_school_id_pickup_id_fkey" FOREIGN KEY ("school_id", "pickup_id") REFERENCES "pickup_points"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transport_charges" ADD CONSTRAINT "transport_charges_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transport_charges" ADD CONSTRAINT "transport_charges_school_id_route_id_fkey" FOREIGN KEY ("school_id", "route_id") REFERENCES "transport_routes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transport_charges" ADD CONSTRAINT "transport_charges_school_id_invoice_id_fkey" FOREIGN KEY ("school_id", "invoice_id") REFERENCES "invoices"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_services" ADD CONSTRAINT "vehicle_services_school_id_vehicle_id_fkey" FOREIGN KEY ("school_id", "vehicle_id") REFERENCES "vehicles"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_values" CHECK (on_hand >= 0 AND min_stock >= 0);
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_values" CHECK (
  kind IN ('RECEIPT', 'ISSUE', 'ADJUSTMENT') AND quantity <> 0 AND abs(quantity) <= 1000000
  AND (kind <> 'RECEIPT' OR quantity > 0) AND (kind <> 'ISSUE' OR quantity < 0)
  AND (kind <> 'ADJUSTMENT' OR reason IS NOT NULL)
  AND source IN ('ONLINE', 'OFFLINE') AND status IN ('POSTED', 'HELD', 'REJECTED')
  AND (status <> 'HELD' OR source = 'OFFLINE'));
ALTER TABLE "assets" ADD CONSTRAINT "assets_values" CHECK (
  condition IN ('NEW', 'GOOD', 'FAIR', 'POOR', 'BROKEN') AND status IN ('IN_USE', 'MAINTENANCE', 'DISPOSED')
  AND ((status = 'DISPOSED') = (disposed_on IS NOT NULL)) AND (cost IS NULL OR cost >= 0));
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_values" CHECK (capacity BETWEEN 1 AND 200);
ALTER TABLE "transport_routes" ADD CONSTRAINT "transport_routes_values" CHECK (fee >= 0);
ALTER TABLE "transport_assignments" ADD CONSTRAINT "transport_assignments_values" CHECK (end_date IS NULL OR end_date >= start_date);
-- One current place per student, and a vehicle serves one route at a time.
CREATE UNIQUE INDEX "transport_assignments_current_key" ON "transport_assignments"("school_id", "student_id") WHERE end_date IS NULL;
CREATE UNIQUE INDEX "transport_routes_vehicle_key" ON "transport_routes"("school_id", "vehicle_id") WHERE archived_at IS NULL;

-- Stock on hand is exactly the sum of posted movements: only this trigger changes it.
CREATE FUNCTION trg_stock_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.on_hand <> 0)
     OR (TG_OP = 'UPDATE' AND NEW.on_hand <> OLD.on_hand AND pg_trigger_depth() < 2) THEN
    RAISE EXCEPTION 'Stock changes only through a stock movement' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "inventory_items_stock" BEFORE INSERT OR UPDATE ON "inventory_items" FOR EACH ROW EXECUTE FUNCTION trg_stock_item_guard();

CREATE FUNCTION trg_stock_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stock history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.status <> 'HELD' OR NEW.status NOT IN ('POSTED', 'REJECTED')) THEN
    RAISE EXCEPTION 'Stock history cannot be rewritten' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'POSTED' THEN
    UPDATE inventory_items SET on_hand = on_hand + NEW.quantity, version = version + 1, updated_at = now()
     WHERE school_id = NEW.school_id AND id = NEW.item_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "stock_movements_apply" BEFORE INSERT OR UPDATE OR DELETE ON "stock_movements" FOR EACH ROW EXECUTE FUNCTION trg_stock_movement();
CREATE TRIGGER "stock_movements_fixed" BEFORE UPDATE ON "stock_movements" FOR EACH ROW
  EXECUTE FUNCTION trg_fixed_columns('item_id', 'kind', 'quantity', 'source', 'created_by_id', 'on_date');

CREATE FUNCTION trg_asset_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'DISPOSED' THEN
    RAISE EXCEPTION 'A disposed asset cannot be changed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "assets_guard" BEFORE UPDATE ON "assets" FOR EACH ROW EXECUTE FUNCTION trg_asset_guard();
CREATE TRIGGER "assets_fixed" BEFORE UPDATE ON "assets" FOR EACH ROW EXECUTE FUNCTION trg_fixed_columns('asset_no');
CREATE TRIGGER "asset_events_append_only" BEFORE UPDATE OR DELETE ON "asset_events" FOR EACH ROW EXECUTE FUNCTION trg_append_only();

CREATE TRIGGER "inventory_items_change_log" AFTER INSERT OR UPDATE OR DELETE ON "inventory_items" FOR EACH ROW EXECUTE FUNCTION trg_change_log();
CREATE TRIGGER "stock_movements_change_log" AFTER INSERT OR UPDATE OR DELETE ON "stock_movements" FOR EACH ROW EXECUTE FUNCTION trg_change_log();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_categories', 'suppliers', 'inventory_items', 'stock_movements', 'asset_categories', 'assets', 'asset_events', 'vehicles', 'drivers', 'transport_routes', 'pickup_points', 'transport_assignments', 'transport_charges', 'vehicle_services'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())',
      t);
  END LOOP;
END $$;
