-- Apply after 2026-12-19_culoca-rls.sql. Reviewed production predicates only.
begin;
set local lock_timeout='2s';
set local search_path=pg_catalog,public,pg_temp;
do $$ declare p record; begin
 for p in select * from pg_policies where schemaname='public'
 and tablename in ('item_comments','item_downloads','item_events','item_favorites','item_likes','item_rights','item_views','license_cart_items','license_purchases','map_shares','profile_rights','user_conversations','user_follows','user_messages','user_notifications','welcome_content')
 and concat(qual,with_check) like '%auth.uid()%' and concat(qual,with_check) not ilike '%select auth.uid()%'
 order by tablename,policyname loop
 execute format('alter policy %I on public.%I',p.policyname,p.tablename)
 || coalesce(' using ('||replace(p.qual,'auth.uid()','(select auth.uid())')||')','')
 || coalesce(' with check ('||replace(p.with_check,'auth.uid()','(select auth.uid())')||')','');
 end loop;
end $$;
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
select count(*) as optimized_rules from pg_policies where schemaname='public' and concat(qual,with_check) ilike '%select auth.uid()%';
commit;
