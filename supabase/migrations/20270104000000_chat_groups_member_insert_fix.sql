-- ============================================================================
-- Fix: group creation failed with 403 when members were added with the group.
--
-- The old insert policy on chat_group_members only let the owner insert their
-- own row before they were a member, and required is_group_admin() for every
-- other row. The creator is not a row in chat_group_members yet at that point,
-- so adding friends violated RLS and the whole group creation rolled back.
--
-- New rule: the group owner may insert any member row (including friends), and
-- a group admin may also add members. Idempotent.
-- ============================================================================

drop policy if exists "chat_group_members - owner or admin insert" on public.chat_group_members;
create policy "chat_group_members - owner or admin insert"
  on public.chat_group_members for insert
  to authenticated
  with check (
    public.is_group_owner(group_id)
    or public.is_group_admin(group_id)
  );

grant execute on function public.is_group_owner(uuid, uuid) to authenticated;
grant execute on function public.is_group_admin(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
