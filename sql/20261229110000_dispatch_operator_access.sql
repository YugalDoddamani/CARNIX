-- Keep the dispatch UI's operator permissions consistent with the server-side
-- delivery management policy. Management already has delivery-route access via
-- can_manage_delivery(); these two dispatch-creation RPCs must allow the same operator.
BEGIN;

DO $dispatch_operator_access$
DECLARE
  v_signature regprocedure;
  v_definition text;
  v_old text := '''admin'',''reception'',''dispatcher''';
  v_new text := '''admin'',''management'',''reception'',''dispatcher''';
  v_signatures regprocedure[] := ARRAY[
    'public.create_tray_dispatch(text,date,text,text,text,uuid[])'::regprocedure,
    'public.create_dispatch_batch(date,text,text,text,jsonb)'::regprocedure
  ];
BEGIN
  FOREACH v_signature IN ARRAY v_signatures LOOP
    v_definition := pg_get_functiondef(v_signature);
    IF position(v_old IN v_definition) = 0 THEN
      RAISE EXCEPTION 'Could not find expected dispatch role guard in %', v_signature;
    END IF;
    EXECUTE replace(v_definition, v_old, v_new);
  END LOOP;
END;
$dispatch_operator_access$;

COMMIT;
