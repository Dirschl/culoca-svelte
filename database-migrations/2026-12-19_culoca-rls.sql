-- Production baseline: 2026-06-18 license-aware rights function, public gallery populated.
begin;
set local lock_timeout='2s';
create schema if not exists culoca_internal;
revoke all on schema culoca_internal from public, anon, authenticated;
create or replace function culoca_internal.is_admin() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.profiles where id=auth.uid() and role_id=3) $$;
create or replace function culoca_internal.guard_fields() returns trigger language plpgsql set search_path='' as $$
begin
 if current_user in ('anon','authenticated') then
  if tg_table_name='profiles' then
   if (tg_op='INSERT' and coalesce(new.role_id,1)<>1) or (tg_op='UPDATE' and new.role_id is distinct from old.role_id) then raise insufficient_privilege; end if;
  elsif (new.profile_id,new.user_id,new.id) is distinct from (old.profile_id,old.user_id,old.id) and not exists(select 1 from public.profiles where id=auth.uid() and role_id=3) then raise insufficient_privilege;
  end if;
 end if;
 return new;
end $$;
create or replace trigger guard_profile_role before insert or update on public.profiles for each row execute function culoca_internal.guard_fields();
create or replace trigger guard_item_owner before update on public.items for each row execute function culoca_internal.guard_fields();
-- Restrict the global role fallback to administrators. Explicit grants remain in effect.
do $$ declare f text:=pg_get_functiondef('public.get_unified_item_rights(uuid,uuid)'::regprocedure); begin
 if position('WHERE p.id = p_user_id;' in f)=0 then raise exception 'Unexpected rights function'; end if;
 f:=replace(f,'SELECT profile_id INTO item_owner_id','SELECT coalesce(profile_id,user_id) INTO item_owner_id');
 execute replace(f,'WHERE p.id = p_user_id;', 'WHERE p.id = p_user_id; IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=p_user_id AND role_id=3) THEN role_permissions:=role_permissions - ''edit'' - ''delete''; END IF;');
end $$;
alter function public.get_unified_item_rights(uuid,uuid) set search_path=pg_catalog,public,pg_temp;
drop policy "Enable read access for all users" on public.items;
drop policy "Authenticated users can view their own items" on public.items;
create policy item_owner_read on public.items for select to authenticated using (coalesce(profile_id,user_id)=(select auth.uid()) or (select culoca_internal.is_admin()));
create policy item_owner_insert on public.items for insert to authenticated with check (profile_id=(select auth.uid()) and user_id=(select auth.uid()));
create policy item_editor_update on public.items for update to authenticated using ((select culoca_internal.is_admin()) or public.get_unified_item_rights(id,(select auth.uid()))->>'edit'='true');
create policy item_editor_delete on public.items for delete to authenticated using ((select culoca_internal.is_admin()) or public.get_unified_item_rights(id,(select auth.uid()))->>'delete'='true');
revoke insert,update,delete,truncate,references,trigger on public.items from anon;
revoke truncate,references,trigger on public.items,public.profiles,public.item_events,public.item_downloads,public.item_views from anon,authenticated;
drop policy "Enable read access for all users" on public.profile_rights;
drop policy "Users can search other users" on public.profiles;
drop policy "User can insert own profile" on public.profiles;
drop policy "User can update own profile" on public.profiles;
drop policy "User can select own profile" on public.profiles;
drop policy "Users can read their own profile" on public.profiles;
drop policy "Users can view own complete profile" on public.profiles;
alter policy "Public can view basic profile info" on public.profiles using (privacy_mode is distinct from 'private' or id=(select auth.uid()) or (select culoca_internal.is_admin()));
alter policy "Users can insert own profile" on public.profiles to authenticated with check (id=(select auth.uid()));
alter policy "Users can update own profile" on public.profiles to authenticated using (id=(select auth.uid())) with check(id=(select auth.uid()));
alter policy "Allow insert item events" on public.item_events to anon,authenticated with check (actor_user_id is not distinct from (select auth.uid()) and exists(select 1 from public.items i where i.id=item_events.item_id and (item_events.owner_user_id is null or item_events.owner_user_id=coalesce(i.profile_id,i.user_id))));
alter policy "Allow insert for all users" on public.item_views to anon,authenticated with check (visitor_id is not distinct from (select auth.uid()) and exists(select 1 from public.items i where i.id=item_views.item_id));
alter policy "System can insert downloads" on public.item_downloads to authenticated with check (user_id=(select auth.uid()) and exists(select 1 from public.items i where i.id=item_downloads.item_id));
alter function public.log_item_download(uuid,uuid,varchar,varchar) security invoker;
alter function public.log_item_download(uuid,uuid,varchar,varchar) set search_path=pg_catalog,public,pg_temp;
revoke execute on function public.log_item_download(uuid,uuid,varchar,varchar) from public,anon;
grant execute on function public.log_item_download(uuid,uuid,varchar,varchar) to authenticated,service_role;
alter function public.log_item_view(uuid,uuid,text,text,inet,double precision,double precision) set search_path=pg_catalog,public,pg_temp;
set local role anon;
do $$ begin
 if exists(select from public.items where is_private) or exists(select from public.profiles where privacy_mode='private') or has_table_privilege('public.items','UPDATE') or not exists(select from public.items) then raise exception 'anonymous scope'; end if;
end $$;
reset role;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000000';
do $$ begin
 if exists(select from public.items where is_private) or not exists(select from public.items) or exists(select from public.profiles where privacy_mode='private') then raise exception 'signed-in scope'; end if;
 if exists(select from (select id from public.items limit 1) i where public.get_unified_item_rights(i.id,auth.uid())->>'edit'='true') then raise exception 'unexpected edit';end if;
 perform 1 from public.item_views limit 1;
 perform 1 from public.item_downloads limit 1;
 perform 1 from public.item_events limit 1;
end $$;
reset role;
commit;
