-- 093: contact-first leads. The website assistant and the chat save the lead as soon as they have name, phone,
-- address/ZIP and the problem, then add the rest (answers, description, photos) to the same lead with a one-time token.
alter table leads add column if not exists update_token uuid default gen_random_uuid();
alter table answer_conversations add column if not exists lead_token text;
select 'ok' as status;
