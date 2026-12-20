-- Phase 22: optional local school server.
--   Cloud side:  local_servers (registered servers and their public keys), local_server_nonces
--                (replay protection for signed requests).
--   Local side:  relay_outbox (every operation accepted locally that the cloud has not yet
--                acknowledged) and relay_state (last contact with the cloud).
-- The same schema is installed on both sides; a deployment uses only its own half.

CREATE TABLE local_servers (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  name varchar(120) NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED')),
  -- Only a hash of the one-time enrolment token is kept.
  enrol_token_hash char(64) UNIQUE,
  enrol_expires_at timestamptz(3),
  -- Ed25519 public key (SPKI DER, base64). The private key never leaves the school server.
  public_key text,
  schema_version integer,
  app_version varchar(40),
  registered_at timestamptz(3),
  last_seen_at timestamptz(3),
  last_push_at timestamptz(3),
  relayed_total integer NOT NULL DEFAULT 0,
  revoked_at timestamptz(3),
  revoked_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  created_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (school_id, id)
);
CREATE INDEX local_servers_school_idx ON local_servers (school_id, status);

CREATE TABLE local_server_nonces (
  server_id uuid NOT NULL REFERENCES local_servers(id) ON DELETE CASCADE,
  nonce varchar(64) NOT NULL,
  seen_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (server_id, nonce)
);
CREATE INDEX local_server_nonces_seen_idx ON local_server_nonces (seen_at);

CREATE TABLE relay_outbox (
  id bigserial PRIMARY KEY,
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  op_id uuid NOT NULL,
  user_id uuid NOT NULL,
  payload jsonb NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACKED', 'CONFLICT', 'REJECTED')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz(3) NOT NULL DEFAULT now(),
  last_error varchar(300),
  result jsonb,
  acked_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (school_id, op_id)
);
CREATE INDEX relay_outbox_due_idx ON relay_outbox (school_id, status, next_attempt_at, id);

CREATE TABLE relay_state (
  school_id uuid PRIMARY KEY REFERENCES schools(id) ON DELETE RESTRICT,
  last_contact_at timestamptz(3),
  last_success_at timestamptz(3),
  last_error varchar(300),
  cloud_schema_version integer,
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);

-- Server identity is looked up before any school is known, so the platform context may read it;
-- schools only ever see their own rows.
ALTER TABLE local_servers ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_servers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_or_platform ON local_servers
  USING (school_id = app_current_school_id() OR app_is_platform())
  WITH CHECK (school_id = app_current_school_id() OR app_is_platform());

ALTER TABLE local_server_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_server_nonces FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_only ON local_server_nonces
  USING (app_is_platform()) WITH CHECK (app_is_platform());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['relay_outbox', 'relay_state'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school_id()) WITH CHECK (school_id = app_current_school_id())', t);
  END LOOP;
END $$;
