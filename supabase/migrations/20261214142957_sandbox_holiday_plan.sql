-- The Razorpay sandbox functions were cloned before the holiday plan existed. Clone the current ones again.
-- Only public.test_* functions change; live billing functions and tables are untouched.
begin;
do $$
declare signature text; definition text; base text; function_name text;
begin
 foreach signature in array array['refresh_paid_license(uuid)','record_billing_payment(jsonb)','record_billing_refund(text,integer)'] loop
  definition:=pg_get_functiondef(('public.'||signature)::regprocedure);
  if definition ilike '%security definer%' then raise exception 'Sandbox clone requires invoker functions'; end if;
  foreach base in array array['access_tokens','licenses','provider_secrets','billing_payments','billing_webhook_events'] loop
   definition:=replace(definition,'public.'||base,'public.billing_test_'||replace(base,'billing_',''));
  end loop;
  foreach function_name in array array['refresh_paid_license','record_billing_payment','record_billing_refund'] loop
   definition:=replace(definition,'public.'||function_name,'public.test_'||function_name);
  end loop;
  definition:=replace(definition,'''SKI-''','''HINTIO-TEST-''');
  definition:=replace(definition,'''billing-owner:''','''test-billing-owner:''');
  execute definition;
  execute 'revoke all on function public.test_'||signature||' from public,anon,authenticated';
  execute 'grant execute on function public.test_'||signature||' to service_role';
 end loop;
end; $$;
commit;
