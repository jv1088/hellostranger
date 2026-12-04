-- HelloStranger initial database schema
-- Run this entire file in Supabase Dashboard > SQL Editor > New query.

create extension if not exists pgcrypto;

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 48),
  country text not null,
  city text not null,
  description text default '',
  created_by uuid references auth.users(id) on delete set null,
  is_public boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  display_name text not null check (char_length(display_name) between 1 and 24),
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);

create index if not exists messages_room_created_idx on public.messages(room_id, created_at);
create index if not exists rooms_country_city_idx on public.rooms(country, city);

alter table public.rooms enable row level security;
alter table public.messages enable row level security;

drop policy if exists "Anyone can read public rooms" on public.rooms;
create policy "Anyone can read public rooms" on public.rooms
  for select using (is_public = true);

drop policy if exists "Authenticated users can create rooms" on public.rooms;
create policy "Authenticated users can create rooms" on public.rooms
  for insert to authenticated with check (auth.uid() = created_by);

drop policy if exists "Room creators can update their rooms" on public.rooms;
create policy "Room creators can update their rooms" on public.rooms
  for update to authenticated using (auth.uid() = created_by) with check (auth.uid() = created_by);

drop policy if exists "Anyone can read messages in public rooms" on public.messages;
create policy "Anyone can read messages in public rooms" on public.messages
  for select using (exists (select 1 from public.rooms r where r.id = room_id and r.is_public = true));

drop policy if exists "Anyone can post to public rooms" on public.messages;
create policy "Anyone can post to public rooms" on public.messages
  for insert to anon, authenticated
  with check (
    char_length(body) between 1 and 1000
    and char_length(display_name) between 1 and 24
    and exists (select 1 from public.rooms r where r.id = room_id and r.is_public = true)
    and (user_id is null or user_id = auth.uid())
  );

-- Enable realtime updates for new messages.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- Seed a few initial public rooms. These are real database rooms after this script runs.
insert into public.rooms (name,country,city,description,is_public)
select v.name,v.country,v.city,v.description,true
from (values
  ('Toronto After Hours','Canada','Toronto','Meet locals, share stories and discover the city.'),
  ('Vancouver Connect','Canada','Vancouver','West coast conversations, coffee and community.'),
  ('New York City','United States','New York','The city that never runs out of stories.'),
  ('London Lounge','United Kingdom','London','A friendly corner for Londoners and visitors.'),
  ('Mumbai Meetup','India','Mumbai','Big city energy. New people. Good conversations.'),
  ('Sydney Social','Australia','Sydney','Say g’day and find your local crowd.')
) as v(name,country,city,description)
where not exists (select 1 from public.rooms r where r.name=v.name and r.city=v.city);
