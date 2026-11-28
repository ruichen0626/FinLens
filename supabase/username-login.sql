-- Upgrade existing FinLens projects to account-name/password registration.
-- After applying this file, disable Confirm email in Supabase's Email provider.
begin;

create unique index if not exists finlens_profile_username_unique
on public.finlens_profiles(lower(username));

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
    -- Preserve existing email-based members and their private records.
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

create or replace function public.finlens_username_auth_ready()
returns boolean language sql stable set search_path = '' as $$ select true; $$;
revoke all on function public.finlens_username_auth_ready() from public;
grant execute on function public.finlens_username_auth_ready() to anon,authenticated;

notify pgrst,'reload schema';
commit;
