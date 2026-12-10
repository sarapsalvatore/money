-- BLOOM: SECOND SETUP SCRIPT
-- Run this once in Supabase > SQL Editor > New query.
-- This extends the tables/functions created by the first successful SQL script.

alter table public.profiles
  add column if not exists full_name text,
  add column if not exists account_number text unique;

alter table public.transactions
  add column if not exists sender_username text,
  add column if not exists receiver_username text;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  message text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

alter table public.notifications enable row level security;

drop policy if exists "Read own notifications" on public.notifications;
create policy "Read own notifications"
on public.notifications for select
to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "Update own notifications" on public.notifications;
create policy "Update own notifications"
on public.notifications for update
to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

grant select, update on public.notifications to authenticated;
grant select on public.profiles, public.wallets, public.transactions to authenticated;

-- New user profiles take their name and username from Supabase Auth metadata.
create or replace function public.create_bloom_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  generated_account text;
  requested_username text;
begin
  requested_username := lower(coalesce(new.raw_user_meta_data->>'username', ''));
  if requested_username !~ '^[a-z0-9._]{3,20}$' then
    requested_username := 'user_' || left(new.id::text, 8);
  end if;

  generated_account := 'BL' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.profiles (id, username, full_name, account_number)
  values (
    new.id,
    requested_username,
    coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), split_part(coalesce(new.email, 'BLOOM user'), '@', 1)),
    generated_account
  );

  insert into public.wallets (user_id, balance)
  values (new.id, 0);

  return new;
end;
$$;

-- Public-safe recipient lookup. It returns only the fields needed to identify an account.
create or replace function public.bloom_find_user(search_query text)
returns table(id uuid, username text, full_name text, account_number text)
language sql
security definer
set search_path = ''
as $$
  select p.id, p.username, p.full_name, p.account_number
  from public.profiles p
  where auth.uid() is not null
    and (
      lower(p.username) = lower(trim(both '@' from search_query))
      or upper(p.account_number) = upper(search_query)
    )
  limit 1;
$$;

-- Atomic transfer: checks balance, moves funds, records the transaction and notifies the recipient.
create or replace function public.bloom_transfer(
  recipient_username text,
  transfer_amount numeric,
  transfer_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender uuid := auth.uid();
  recipient uuid;
  sender_name text;
  recipient_name text;
begin
  if sender is null then raise exception 'You must be logged in'; end if;
  if transfer_amount is null or transfer_amount <= 0 then raise exception 'Invalid amount'; end if;

  select id, username into recipient, recipient_name
  from public.profiles
  where lower(username) = lower(trim(both '@' from recipient_username));

  if recipient is null then raise exception 'User not found'; end if;
  if recipient = sender then raise exception 'You cannot transfer to yourself'; end if;

  select username into sender_name from public.profiles where id = sender;

  perform 1 from public.wallets
  where user_id in (sender, recipient)
  order by user_id
  for update;

  update public.wallets
  set balance = balance - transfer_amount, updated_at = now()
  where user_id = sender and balance >= transfer_amount;

  if not found then raise exception 'Insufficient funds'; end if;

  update public.wallets
  set balance = balance + transfer_amount, updated_at = now()
  where user_id = recipient;

  insert into public.transactions
    (sender_id, receiver_id, amount, type, note, sender_username, receiver_username)
  values
    (sender, recipient, transfer_amount, 'transfer', nullif(transfer_note, ''), sender_name, recipient_name);

  insert into public.notifications (user_id, message)
  values (recipient, sender_name || ' sent you ' || transfer_amount::text || ' EUR. ♡');
end;
$$;

-- Only an account whose profile role is admin can top up a wallet.
create or replace function public.bloom_topup(
  target_username text,
  topup_amount numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid;
  admin_name text;
  target_name text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Admin access required';
  end if;

  if topup_amount is null or topup_amount <= 0 then raise exception 'Invalid amount'; end if;

  select id, username into target, target_name
  from public.profiles
  where lower(username) = lower(trim(both '@' from target_username));

  if target is null then raise exception 'User not found'; end if;

  select username into admin_name from public.profiles where id = auth.uid();

  update public.wallets
  set balance = balance + topup_amount, updated_at = now()
  where user_id = target;

  insert into public.transactions
    (sender_id, receiver_id, amount, type, note, sender_username, receiver_username)
  values
    (auth.uid(), target, topup_amount, 'topup', 'BLOOM virtual balance top-up', admin_name, target_name);

  insert into public.notifications (user_id, message)
  values (target, 'You received a BLOOM top-up of ' || topup_amount::text || ' EUR. ♡');
end;
$$;

revoke all on function public.bloom_find_user(text) from public;
revoke all on function public.bloom_transfer(text, numeric, text) from public;
revoke all on function public.bloom_topup(text, numeric) from public;
grant execute on function public.bloom_find_user(text) to authenticated;
grant execute on function public.bloom_transfer(text, numeric, text) to authenticated;
grant execute on function public.bloom_topup(text, numeric) to authenticated;

-- After you create and confirm YOUR account, replace the email below and run this
-- separately to make your own profile the owner/admin.
-- update public.profiles
-- set role = 'admin'
-- where id = (select id from auth.users where lower(email) = lower('YOUR_EMAIL_HERE'));

-- Then log out and back in. Use the Owner's little control room on My account
-- to add the initial virtual balance of 100000000000 EUR.
update public.profiles
set role = 'admin'
where id = (
  select id
  from auth.users
  where lower(email) = lower('sarkapohlodkova5@gmail.com')
);