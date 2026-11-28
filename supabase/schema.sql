-- Run once in a new Supabase Free project's SQL Editor.
-- Only FinLens-prefixed objects are created. Passwords stay in Supabase Auth.
begin;

create table if not exists public.finlens_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  email text not null default '' check (length(email) <= 254),
  name text not null check (length(name) between 1 and 40),
  default_year integer not null default 2025 check (default_year between 1900 and 2100),
  created_at timestamptz not null default now()
);
create table if not exists public.finlens_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_code text not null check (company_code ~ '^[0-9]{4,6}$'),
  report_year integer not null check (report_year between 1900 and 2100),
  filename text not null check (length(filename) between 1 and 500),
  document_hash text not null check (document_hash ~ '^[a-f0-9]{64}$'),
  document_type text not null check (document_type in ('annual','q4')),
  created_at timestamptz not null default now(),
  unique(user_id,company_code,report_year,document_hash,document_type)
);
create table if not exists public.finlens_analysis_runs (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.finlens_reports(id) on delete cascade,
  model_version text not null check (length(model_version) between 1 and 100),
  decision_score double precision not null check (decision_score > '-Infinity'::float8 and decision_score < 'Infinity'::float8),
  decision_score_exact text not null,
  classification text not null check (classification in ('higher','lower')),
  characters integer not null check (characters between 1 and 100000000),
  analyzed_at timestamptz not null,
  duration_ms integer not null check (duration_ms >= 0),
  features jsonb not null check (jsonb_typeof(features) = 'array' and jsonb_array_length(features) <= 24),
  matched_features integer not null check (matched_features >= 0),
  check ((decision_score > 0 and classification = 'higher') or (decision_score <= 0 and classification = 'lower')),
  unique(report_id,model_version)
);
create table if not exists public.finlens_watchlist (
  user_id uuid not null references auth.users(id) on delete cascade,
  company_code text not null check (company_code ~ '^[0-9]{4,6}$'),
  created_at timestamptz not null default now(),
  primary key(user_id,company_code)
);
create table if not exists public.finlens_models (
  version text primary key check (length(version) between 1 and 100),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  storage_path text not null unique,
  bytes bigint not null check (bytes > 0),
  feature_count integer not null check (feature_count > 0),
  created_at timestamptz not null default now()
);
create index if not exists finlens_reports_owner on public.finlens_reports(user_id,created_at desc);
create unique index if not exists finlens_profile_username_unique on public.finlens_profiles(lower(username));

alter table public.finlens_profiles enable row level security;
alter table public.finlens_reports enable row level security;
alter table public.finlens_analysis_runs enable row level security;
alter table public.finlens_watchlist enable row level security;
alter table public.finlens_models enable row level security;

revoke all on public.finlens_profiles,public.finlens_reports,public.finlens_analysis_runs,public.finlens_watchlist,public.finlens_models from anon,authenticated;
grant select on public.finlens_profiles,public.finlens_reports,public.finlens_analysis_runs,public.finlens_watchlist to authenticated;
grant update(name,email,default_year) on public.finlens_profiles to authenticated;
grant delete on public.finlens_reports to authenticated;
grant insert,delete on public.finlens_watchlist to authenticated;
grant select on public.finlens_models to anon,authenticated;

drop policy if exists finlens_profile_read on public.finlens_profiles;
create policy finlens_profile_read on public.finlens_profiles for select to authenticated using ((select auth.uid()) = id);
drop policy if exists finlens_profile_update on public.finlens_profiles;
create policy finlens_profile_update on public.finlens_profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
drop policy if exists finlens_reports_read on public.finlens_reports;
create policy finlens_reports_read on public.finlens_reports for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists finlens_reports_delete on public.finlens_reports;
create policy finlens_reports_delete on public.finlens_reports for delete to authenticated using ((select auth.uid()) = user_id);
drop policy if exists finlens_runs_read on public.finlens_analysis_runs;
create policy finlens_runs_read on public.finlens_analysis_runs for select to authenticated using (exists(select 1 from public.finlens_reports r where r.id = report_id and r.user_id = (select auth.uid())));
drop policy if exists finlens_watchlist_read on public.finlens_watchlist;
create policy finlens_watchlist_read on public.finlens_watchlist for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists finlens_watchlist_insert on public.finlens_watchlist;
create policy finlens_watchlist_insert on public.finlens_watchlist for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists finlens_watchlist_delete on public.finlens_watchlist;
create policy finlens_watchlist_delete on public.finlens_watchlist for delete to authenticated using ((select auth.uid()) = user_id);
drop policy if exists finlens_models_read on public.finlens_models;
create policy finlens_models_read on public.finlens_models for select to anon,authenticated using (true);

create or replace function public.finlens_new_member()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  account_name text;
  contact_email text;
begin
  if split_part(lower(new.email),'@',2) = 'accounts.finlens.invalid' then
    account_name := lower(btrim(new.raw_user_meta_data->>'finlens_username'));
    if account_name is null or account_name !~ '^[a-z0-9_.-]{3,40}$'
       or encode(sha256(convert_to(account_name,'UTF8')),'hex') || '@accounts.finlens.invalid' <> lower(new.email) then
      raise exception 'Invalid FinLens account identifier.' using errcode = '22023';
    end if;
    contact_email := '';
  else
    account_name := new.email;
    contact_email := new.email;
  end if;
  insert into public.finlens_profiles(id,username,email,name)
  values(new.id,account_name,contact_email,left(split_part(account_name,'@',1),40))
  on conflict(id) do nothing;
  return new;
end;
$$;
revoke all on function public.finlens_new_member() from public,anon,authenticated;
drop trigger if exists finlens_member_created on auth.users;
create trigger finlens_member_created after insert on auth.users for each row execute function public.finlens_new_member();

create or replace function public.finlens_username_auth_ready()
returns boolean language sql stable set search_path = '' as $$ select true; $$;
revoke all on function public.finlens_username_auth_ready() from public;
grant execute on function public.finlens_username_auth_ready() to anon,authenticated;

-- Both inserts run in one transaction. Ownership always comes from the signed-in user.
create or replace function public.finlens_save_analysis(p_report jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  saved_report_id uuid;
  feature jsonb;
  score double precision;
begin
  if owner_id is null then raise exception '請先登入。' using errcode = '42501'; end if;
  if jsonb_typeof(p_report) is distinct from 'object'
     or p_report->>'model_version' is distinct from 'original-sgd-70-30-v1'
     or jsonb_typeof(p_report->'features') is distinct from 'array' then
    raise exception '分析摘要格式或模型版本不正確。' using errcode = '22023';
  end if;
  if octet_length(p_report::text) > 98304 or jsonb_array_length(p_report->'features') > 24 then
    raise exception '分析摘要超過保存大小限制。' using errcode = '22023';
  end if;
  for feature in select value from jsonb_array_elements(p_report->'features') loop
    if jsonb_typeof(feature) is distinct from 'object'
       or jsonb_typeof(feature->'term') is distinct from 'string'
       or length(feature->>'term') > 100
       or jsonb_typeof(feature->'contribution') is distinct from 'number'
       or jsonb_typeof(feature->'tfidf') is distinct from 'number'
       or jsonb_typeof(feature->'weight') is distinct from 'number'
       or (select count(*) from jsonb_object_keys(feature)) <> 4 then
      raise exception '文字特徵格式不正確。' using errcode = '22023';
    end if;
  end loop;
  if jsonb_typeof(p_report->'decision_score') is distinct from 'number' then
    raise exception '模型分數不正確。' using errcode = '22023';
  end if;
  score := (p_report->>'decision_score')::double precision;
  insert into public.finlens_reports(user_id,company_code,report_year,filename,document_hash,document_type)
  values(owner_id,p_report->>'company_code',(p_report->>'report_year')::integer,p_report->>'filename',p_report->>'document_hash',p_report->>'document_type')
  on conflict(user_id,company_code,report_year,document_hash,document_type)
  do update set filename = public.finlens_reports.filename
  returning id into saved_report_id;
  insert into public.finlens_analysis_runs(report_id,model_version,decision_score,decision_score_exact,classification,characters,analyzed_at,duration_ms,features,matched_features)
  values(saved_report_id,p_report->>'model_version',score,p_report->>'decision_score',p_report->>'classification',(p_report->>'characters')::integer,(p_report->>'analyzed_at')::timestamptz,(p_report->>'duration_ms')::integer,p_report->'features',(p_report->>'matched_features')::integer)
  on conflict(report_id,model_version) do nothing;
  return saved_report_id;
end;
$$;
revoke all on function public.finlens_save_analysis(jsonb) from public,anon;
grant execute on function public.finlens_save_analysis(jsonb) to authenticated;

-- Only the already-public trained model goes here, never member data.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('finlens-models','finlens-models',true,26214400,array['application/json'])
on conflict(id) do nothing;

notify pgrst,'reload schema';
commit;
