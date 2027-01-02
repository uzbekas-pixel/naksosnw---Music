-- Liked / favorite artists, synced per signed-in account.
create table if not exists public.user_artist_likes (
  user_id    uuid not null references auth.users (id) on delete cascade,
  artist_key text not null,
  name       text not null,
  liked_at   bigint not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, artist_key)
);

create index if not exists user_artist_likes_user_liked_idx
  on public.user_artist_likes (user_id, liked_at desc);

alter table public.user_artist_likes enable row level security;

drop policy if exists "user_artist_likes — owner access" on public.user_artist_likes;
create policy "user_artist_likes — owner access"
  on public.user_artist_likes
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
