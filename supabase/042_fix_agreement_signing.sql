-- FixAFlood: fix partner agreement signing ("Sorry, that did not go through").
-- The signer's title and email had the same names as table columns, so the save failed. Run in Supabase > SQL Editor. Safe to re-run.

drop function if exists sign_agreement(uuid, text, text, text, text, boolean);
create function sign_agreement(t uuid, signer text, signer_title text, signer_email text, sig text, agree boolean) returns json
language plpgsql security definer set search_path = public as $$
declare a partner_agreements; hdr json;
begin
  if not coalesce(agree, false) then return json_build_object('error', 'Please check the box to agree.'); end if;
  if length(trim(coalesce(signer, ''))) < 2 then return json_build_object('error', 'Please type your full name.'); end if;
  if sig is null or sig !~ '^data:image/png;base64,' or length(sig) < 500 or length(sig) > 600000 then return json_build_object('error', 'Please draw your signature.'); end if;
  select * into a from partner_agreements where public_token = sign_agreement.t for update;
  if a.id is null or a.status in ('void','draft') then return json_build_object('error', 'This agreement link is not valid.'); end if;
  if a.status = 'signed' then return json_build_object('ok', true, 'already', true); end if;
  if a.status = 'declined' then return json_build_object('error', 'This agreement was declined. Contact FixAFlood for a new one.'); end if;
  begin hdr := current_setting('request.headers', true)::json; exception when others then hdr := null; end;
  update partner_agreements set snapshot = agreement_context(a)::jsonb, status = 'signed', signed_at = now(), signer_name = trim(signer),
    signer_title = nullif(trim(coalesce(sign_agreement.signer_title,'')), ''), signer_email = nullif(lower(trim(coalesce(sign_agreement.signer_email,''))), ''), signature_png = sig,
    ip = split_part(coalesce(hdr ->> 'x-forwarded-for', ''), ',', 1), user_agent = left(coalesce(hdr ->> 'user-agent', ''), 300)
  where id = a.id;
  return json_build_object('ok', true);
end $$;

-- FixAFlood logo on territory and services agreements (signing page, preview and printed copy)
update agreement_templates set settings = settings || jsonb_build_object('faf_logo_url', 'https://fixaflood.com/assets/fixaflood-logo@2x.png')
where key = 'territory_services';

select 'ready' as agreement_signing_fixed, settings->>'faf_logo_url' as logo from agreement_templates where key = 'territory_services';
