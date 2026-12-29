-- Shared promo codes: one row per code, readable by everyone, writable only by admins.
-- Redemption counts and redeemed-by scopes are updated through the security-definer RPC
-- so non-admin users can redeem without being able to edit or delete codes.

create table if not exists public.promo_codes (
  id text primary key,
  code text not null unique,
  days int not null check (days >= 1 and days <= 3650),
  max_uses int check (max_uses is null or (max_uses >= 1 and max_uses <= 100000)),
  expires_at bigint,
  used_count int not null default 0,
  disabled boolean not null default false,
  created_at bigint not null,
  redeemed_by text[] not null default '{}'
);

alter table public.promo_codes enable row level security;

drop policy if exists "promo_codes_select_all" on public.promo_codes;
create policy "promo_codes_select_all" on public.promo_codes
  for select using (true);

drop policy if exists "promo_codes_admin_write" on public.promo_codes;
create policy "promo_codes_admin_write" on public.promo_codes
  for all using (public.is_app_admin()) with check (public.is_app_admin());

create or replace function public.redeem_promo_code(p_code text, p_scope text)
returns table(ok boolean, error text, days int, used_count int)
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.promo_codes%rowtype;
  v_now bigint := (extract(epoch from now()) * 1000)::bigint;
begin
  select * into v from public.promo_codes where code = p_code for update;
  if not found then
    return query select false, 'notFound'::text, null::int, null::int;
    return;
  end if;
  if v.disabled then
    return query select false, 'inactive'::text, null::int, null::int;
    return;
  end if;
  if v.expires_at is not null and v.expires_at <= v_now then
    return query select false, 'expired'::text, null::int, null::int;
    return;
  end if;
  if v.max_uses is not null and v.used_count >= v.max_uses then
    return query select false, 'limit'::text, null::int, null::int;
    return;
  end if;
  if p_scope = any (v.redeemed_by) then
    return query select false, 'used'::text, null::int, null::int;
    return;
  end if;
  update public.promo_codes
     set used_count = used_count + 1,
         redeemed_by = array_append(redeemed_by, p_scope)
   where code = p_code;
  return query select true, null::text, v.days, v.used_count + 1;
end;
$$;