BEGIN;

ALTER TABLE crm.privacy_requests
  ADD COLUMN IF NOT EXISTS subject_email text,
  ADD COLUMN IF NOT EXISTS identity_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS export_url text,
  ADD COLUMN IF NOT EXISTS completed_by uuid REFERENCES crm.users(user_id),
  ADD COLUMN IF NOT EXISTS rejected_reason text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS crm.exports (
  export_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES crm.privacy_requests(request_id) ON DELETE RESTRICT,
  customer_ref text,
  export_url text,
  sha256 text,
  generated_by uuid REFERENCES crm.users(user_id),
  generated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm.privacy_identity_verifications (
  verification_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES crm.privacy_requests(request_id) ON DELETE RESTRICT,
  verified_by uuid NOT NULL REFERENCES crm.users(user_id),
  evidence text NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm.deletion_requests (
  deletion_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES crm.privacy_requests(request_id) ON DELETE RESTRICT,
  customer_ref text,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'EXECUTED', 'REJECTED')),
  approved_by uuid REFERENCES crm.users(user_id),
  executed_by uuid REFERENCES crm.users(user_id),
  approved_at timestamptz,
  executed_at timestamptz,
  evidence text
);

ALTER TABLE crm.retention_runs
  ADD COLUMN IF NOT EXISTS cutoff_at timestamptz,
  ADD COLUMN IF NOT EXISTS records_considered integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS records_purged integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS started_by uuid REFERENCES crm.users(user_id),
  ADD COLUMN IF NOT EXISTS detail text;

CREATE INDEX IF NOT EXISTS idx_privacy_requests_customer
  ON crm.privacy_requests(customer_ref, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_status
  ON crm.privacy_requests(status, due_at);
CREATE INDEX IF NOT EXISTS idx_access_logs_created
  ON crm.access_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_exports_request
  ON crm.exports(request_id, generated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_deletion_request
  ON crm.deletion_requests(request_id)
  WHERE status IN ('PENDING','APPROVED','EXECUTED');

CREATE OR REPLACE VIEW crm.r3_privacy_due AS
SELECT request_id, customer_ref, request_type, status, due_at, identity_verified,
       created_at, export_url
FROM crm.privacy_requests
WHERE status IN ('OPEN','IN_REVIEW')
ORDER BY due_at;

COMMIT;
