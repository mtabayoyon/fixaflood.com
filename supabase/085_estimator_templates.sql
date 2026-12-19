-- 085: let the learn function (service role) copy starter estimate templates into new estimator workspaces.
grant execute on function copy_estimate_templates(uuid, uuid) to service_role;
select 'ok' as status;
