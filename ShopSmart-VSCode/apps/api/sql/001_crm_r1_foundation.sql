BEGIN;

ALTER TABLE crm.cases
  ALTER COLUMN customer_ref DROP NOT NULL;

ALTER TABLE crm.cases
  ADD CONSTRAINT verified_customer_requires_reference
  CHECK ((NOT customer_verified) OR customer_ref IS NOT NULL);

ALTER TABLE crm.surveys
  ADD COLUMN IF NOT EXISTS nps_rating integer,
  ADD CONSTRAINT surveys_nps_rating_check
  CHECK (nps_rating IS NULL OR (nps_rating BETWEEN 0 AND 10));

CREATE TABLE IF NOT EXISTS crm.event_outbox (
  event_id uuid PRIMARY KEY,
  event_type text NOT NULL,
  topic text NOT NULL,
  event_time timestamptz NOT NULL,
  session_id uuid,
  channel text NOT NULL DEFAULT 'crm'
    CHECK (channel = 'crm'),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  delivery_status text NOT NULL DEFAULT 'PENDING'
    CHECK (delivery_status IN ('PENDING', 'DELIVERED', 'FAILED')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_outbox_pending
  ON crm.event_outbox(next_attempt_at, event_id)
  WHERE delivery_status = 'PENDING';

CREATE TABLE IF NOT EXISTS crm.idempotency_keys (
  key text PRIMARY KEY,
  method text NOT NULL,
  path text NOT NULL,
  request_hash text NOT NULL,
  response_status integer NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm.access_logs (
  access_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid REFERENCES crm.users(user_id),
  customer_ref text,
  case_id uuid REFERENCES crm.cases(case_id),
  action text NOT NULL,
  permitted boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_access_logs_actor_time
  ON crm.access_logs(actor_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS crm.refunds (
  refund_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES crm.cases(case_id) ON DELETE RESTRICT,
  order_id text NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  status text NOT NULL DEFAULT 'PENDING_APPROVAL'
    CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'ISSUED', 'REJECTED')),
  requested_by uuid NOT NULL REFERENCES crm.users(user_id),
  approved_by uuid REFERENCES crm.users(user_id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  issued_at timestamptz
);

CREATE TABLE IF NOT EXISTS crm.privacy_requests (
  request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_ref text,
  request_type text NOT NULL
    CHECK (request_type IN ('ACCESS', 'CORRECTION', 'DELETION')),
  status text NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'IN_REVIEW', 'COMPLETED', 'REJECTED')),
  due_at timestamptz NOT NULL,
  export_url text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm.customer_merges (
  merge_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  survivor_ref text NOT NULL,
  merged_ref text NOT NULL,
  matched_on text NOT NULL,
  score numeric(5,2),
  confirmed_by uuid NOT NULL REFERENCES crm.users(user_id),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  unmerged_at timestamptz,
  CHECK (survivor_ref <> merged_ref)
);

CREATE TABLE IF NOT EXISTS crm.retention_runs (
  run_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_type text NOT NULL,
  note_count integer NOT NULL DEFAULT 0 CHECK (note_count >= 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE OR REPLACE FUNCTION crm.record_outbound_first_response()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.direction = 'OUTBOUND' THEN
    UPDATE crm.cases
      SET first_response_timestamp = COALESCE(first_response_timestamp, NEW.created_at)
      WHERE case_id = NEW.case_id;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_interactions_first_response ON crm.interactions;
CREATE TRIGGER trg_interactions_first_response
AFTER INSERT ON crm.interactions
FOR EACH ROW
EXECUTE FUNCTION crm.record_outbound_first_response();

CREATE OR REPLACE VIEW crm.ombud_watch AS
SELECT case_id, status, owner_user_id, ombud_escalation_due,
       ombud_eligible_at, ombud_ack_due_at
FROM crm.cases
WHERE (
  is_complaint
  AND status NOT IN ('RESOLVED', 'CLOSED')
  AND (
    ombud_escalation_due < now()
    OR (ombud_referred_at IS NOT NULL AND ombud_acknowledged_at IS NULL)
  )
);

COMMIT;
