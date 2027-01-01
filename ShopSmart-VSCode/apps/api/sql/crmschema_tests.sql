BEGIN;

DO $$
DECLARE
  v_agent uuid := gen_random_uuid();
  v_case uuid := gen_random_uuid();
BEGIN
  INSERT INTO crm.users(user_id,email,display_name,role,team)
  VALUES(v_agent,'throwaway-agent@example.invalid','Throwaway Agent','SUPPORT_AGENT','Test');

  INSERT INTO crm.cases(
    case_id, customer_ref, customer_verified, contact_channel, category, priority,
    status, team, created_by
  )
  VALUES(
    v_case, NULL, false, 'EMAIL', 'OTHER', 'NORMAL',
    'NEW', 'Test', v_agent
  );

  BEGIN
    UPDATE crm.cases SET status='OPEN' WHERE case_id=v_case;
    RAISE EXCEPTION 'OPEN without owner should fail';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  INSERT INTO crm.case_assignments(
    case_id, previous_owner, new_owner, changed_by, reason_code
  )
  VALUES(v_case,NULL,v_agent,v_agent,'INITIAL');

  UPDATE crm.cases SET owner_user_id=v_agent,status='OPEN' WHERE case_id=v_case;

  BEGIN
    UPDATE crm.cases SET status='RESOLVED' WHERE case_id=v_case;
    RAISE EXCEPTION 'RESOLVED without resolution should fail';
  EXCEPTION WHEN raise_exception THEN
    NULL;
  END;

  INSERT INTO crm.resolution_records(
    case_id, root_cause, method, outcome, preventable, completed_by
  )
  VALUES(v_case,'OTHER','INFORMATION_GIVEN','SOLVED','NO',v_agent);

  UPDATE crm.cases SET status='RESOLVED' WHERE case_id=v_case;

  IF NOT EXISTS (
    SELECT 1 FROM crm.cases
    WHERE case_id=v_case
      AND status='RESOLVED'
      AND resolved_timestamp IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'resolution timestamp was not set';
  END IF;
END;
$$;

ROLLBACK;
