-- Run after uploading public/model/sgd.json to:
-- Storage > finlens-models > original-sgd-70-30-v1/sgd.json
do $$
begin
  if exists(select 1 from public.finlens_models where version = 'original-sgd-70-30-v1' and sha256 <> 'fc890a46c0dc39e908f876c0e2a4571ad6617561d2b5fcacbed617b8282a5ff5') then
    raise exception 'This version already refers to a different model artifact.';
  end if;
  insert into public.finlens_models(version,sha256,storage_path,bytes,feature_count)
  values('original-sgd-70-30-v1','fc890a46c0dc39e908f876c0e2a4571ad6617561d2b5fcacbed617b8282a5ff5','original-sgd-70-30-v1/sgd.json',3959125,80000)
  on conflict(version) do nothing;
end;
$$;
