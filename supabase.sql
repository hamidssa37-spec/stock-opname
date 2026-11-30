
-- STOCK OPNAME APP | Supabase SQL
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  role text not null default 'member' check (role in ('admin','member')),
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean language sql stable security definer
set search_path = public
as $$ select exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'); $$;

create table if not exists public.stock_items (
  id uuid primary key default gen_random_uuid(),
  item_no integer,
  location text not null default '',
  part_no text not null,
  description text not null default '',
  bank text not null default '',
  bay text not null default '',
  level text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(part_no, location)
);

-- Qty System dipisahkan agar anggota tidak dapat membacanya.
create table if not exists public.stock_system_qty (
  item_id uuid primary key references public.stock_items(id) on delete cascade,
  qty_system numeric not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.stock_items(id) on delete cascade,
  member_id uuid not null references auth.users(id) on delete cascade,
  qty_count numeric not null check (qty_count >= 0),
  note text not null default '',
  status text not null default 'submitted' check (status in ('submitted','not_valid','under_verification','approved','recount')),
  admin_note text not null default '',
  counted_at timestamptz not null default now(),
  verified_at timestamptz,
  verified_by uuid references auth.users(id),
  unique(item_id, member_id)
);

alter table public.profiles enable row level security;
alter table public.stock_items enable row level security;
alter table public.stock_system_qty enable row level security;
alter table public.stock_counts enable row level security;

drop policy if exists "profile read self or admin" on public.profiles;
create policy "profile read self or admin" on public.profiles for select to authenticated using (id = auth.uid() or public.is_admin());
drop policy if exists "profile update self" on public.profiles;

drop policy if exists "items read authenticated" on public.stock_items;
create policy "items read authenticated" on public.stock_items for select to authenticated using (true);
drop policy if exists "items admin all" on public.stock_items;
create policy "items admin all" on public.stock_items for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "system qty admin only" on public.stock_system_qty;
create policy "system qty admin only" on public.stock_system_qty for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "counts read own or admin" on public.stock_counts;
create policy "counts read own or admin" on public.stock_counts for select to authenticated using (member_id = auth.uid() or public.is_admin());
drop policy if exists "member insert own count" on public.stock_counts;
create policy "member insert own count" on public.stock_counts for insert to authenticated with check (member_id = auth.uid() and status in ('submitted','not_valid'));
drop policy if exists "member update own count" on public.stock_counts;
create policy "member update own count" on public.stock_counts for update to authenticated using (member_id = auth.uid()) with check (member_id = auth.uid() and status in ('submitted','not_valid'));
drop policy if exists "admin manage counts" on public.stock_counts;
create policy "admin manage counts" on public.stock_counts for all to authenticated using (public.is_admin()) with check (public.is_admin());

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.stock_items to authenticated;
grant select, insert, update, delete on public.stock_counts to authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.stock_system_qty to authenticated;

-- Buat profil otomatis untuk user baru sebagai member.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles(id, full_name, role)
  values(new.id, coalesce(new.raw_user_meta_data->>'full_name',''), 'member')
  on conflict (id) do nothing;
  return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Admin harus mempromosikan akun admin secara manual dari SQL Editor:
-- update public.profiles set role='admin' where id='UUID_USER_ADMIN';
