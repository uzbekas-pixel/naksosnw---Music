-- ============================================================================
-- Account activity log — reliable client inserts
--
-- Allows a signed-in user to write their own history rows (actor_id either the
-- signed-in user or explicitly supplied) and admins to write any user's rows.
-- Also grants the table privileges needed by the authenticated role.
-- Idempotent: safe to run more than once.
-- ============================================================================

alter table public.account_activity_log
  alter column actor_id set default auth.uid();

grant select, insert on public.account_activity_log to authenticated;

drop policy if exists "account_activity_log - insert own or admin" on public.account_activity_log;
create policy "account_activity_log - insert own or admin"
  on public.account_activity_log for insert
  to authenticated
  with check (
    public.is_app_admin()
    or (
      user_id = auth.uid()
      and (actor_id is null or actor_id = auth.uid())
    )
  );

-- Ensure the timeline can be read by its owner and by admins.
drop policy if exists "account_activity_log - read own or admin" on public.account_activity_log;
create policy "account_activity_log - read own or admin"
  on public.account_activity_log for select
  to authenticated
  using (user_id = auth.uid() or public.is_app_admin());

notify pgrst, 'reload schema';
