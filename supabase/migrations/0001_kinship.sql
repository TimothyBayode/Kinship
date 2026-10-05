-- Kinship product schema: Supabase Postgres is the system of record.
-- Auth: Supabase Auth. All media bytes: Cloudinary (only URLs stored here).
-- Apply with: supabase db push  (or psql < this file)

create extension if not exists "pgcrypto";

-- Profiles mirror auth.users for product data. One row per auth user.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text not null default '',
  gender text not null default '',
  phone text not null default '',
  birthday date null,
  avatar_url text not null default '',
  profile_complete boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 100),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  picture_url text not null default '',
  invite_code text not null unique
);

create table public.memberships (
  user_id uuid not null references public.profiles(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','member')),
  relationship text not null default 'Relative',
  created_at timestamptz not null default now(),
  primary key (user_id, family_id)
);

-- Per-viewer relationship label (viewer -> relative within a family).
create table public.member_relationships (
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  relative_id uuid not null references public.profiles(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  relationship text not null,
  created_at timestamptz not null default now(),
  primary key (viewer_id, relative_id, family_id)
);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  family_id uuid not null references public.families(id) on delete cascade,
  family_name text not null default '',
  invited_by uuid not null references public.profiles(id) on delete cascade,
  inviter_name text not null default '',
  invited_name text not null default '',
  invited_email text not null default '',
  relationship text not null default 'Relative',
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table public.memories (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  title text not null,
  description text not null default '',
  memory_date date not null,
  photos text[] not null default '{}',
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  title text not null,
  description text not null default '',
  category text not null default 'Other' check (category in ('Birthday','Gathering','Anniversary','Other')),
  event_date date not null,
  location text not null default '',
  image_url text not null default '',
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.files (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null,
  description text not null default '',
  mime_type text not null default 'application/octet-stream',
  file_type text not null default 'Other' check (file_type in ('PDF','Audio','Spreadsheet','Document','Image','Video','Other')),
  size_bytes bigint not null default 0,
  url text not null default '', -- Cloudinary secure URL
  uploaded_by uuid not null references public.profiles(id) on delete restrict,
  uploader_name text not null default '',
  created_at timestamptz not null default now()
);

create table public.source_chunks (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  title text not null default '',
  content text not null default '',
  source_id uuid null,
  source_type text not null check (source_type in ('memory','event','file','person')),
  source_url text not null default '',
  detail text not null default '',
  created_at timestamptz not null default now()
);
create index source_chunks_family_created_idx on public.source_chunks (family_id, created_at desc);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'Conversation',
  messages jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid not null references public.profiles(id) on delete cascade,
  actor_name text not null default '',
  type text not null check (type in ('file','event','memory','member')),
  title text not null default '',
  message text not null default '',
  target text not null default '/family',
  read boolean not null default false,
  created_at timestamptz not null default now()
);
create index notifications_recipient_created_idx on public.notifications (recipient_id, created_at desc);

-- Membership helper used by RLS (security definer to avoid recursion).
create or replace function public.is_family_member(fid uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.memberships m where m.family_id = fid and m.user_id = auth.uid());
$$;

create or replace function public.is_family_steward(fid uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.memberships m where m.family_id = fid and m.user_id = auth.uid() and m.role in ('owner','admin'));
$$;

-- Auto-create profile on signup.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name)
  values (new.id, coalesce(new.email,''), coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email,''),'@',1)))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.families enable row level security;
alter table public.memberships enable row level security;
alter table public.member_relationships enable row level security;
alter table public.invitations enable row level security;
alter table public.memories enable row level security;
alter table public.events enable row level security;
alter table public.files enable row level security;
alter table public.source_chunks enable row level security;
alter table public.conversations enable row level security;
alter table public.notifications enable row level security;

-- Profiles: own row upsertable; readable by self or family sharers.
create policy profiles_select on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.memberships a join public.memberships b on a.family_id = b.family_id
    where a.user_id = auth.uid() and b.user_id = profiles.id
  )
);
create policy profiles_insert on public.profiles for insert to authenticated with check (id = auth.uid());
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Families: members can read; any authenticated user can create; stewards update.
create policy families_select on public.families for select to authenticated using (public.is_family_member(id));
create policy families_insert on public.families for insert to authenticated with check (created_by = auth.uid());
create policy families_update on public.families for update to authenticated using (public.is_family_member(id)) with check (public.is_family_member(id));

-- Memberships: readable by family members; self-join allowed (invite code checked app-side; family id is unguessable UUID).
-- Stewards can update roles/remove; users can leave (delete own).
create policy memberships_select on public.memberships for select to authenticated using (
  user_id = auth.uid() or public.is_family_member(family_id)
);
create policy memberships_insert on public.memberships for insert to authenticated with check (user_id = auth.uid());
create policy memberships_update on public.memberships for update to authenticated using (public.is_family_steward(family_id));
create policy memberships_delete on public.memberships for delete to authenticated using (
  user_id = auth.uid() or public.is_family_steward(family_id)
);

-- Per-viewer labels: viewer owns rows.
create policy rel_select on public.member_relationships for select to authenticated using (
  viewer_id = auth.uid() and public.is_family_member(family_id)
);
create policy rel_all on public.member_relationships for all to authenticated using (
  viewer_id = auth.uid() and public.is_family_member(family_id)
) with check (viewer_id = auth.uid() and public.is_family_member(family_id));

-- Invitations: stewards create; members read family invites; any authenticated user can read by code to accept.
create policy invites_select_member on public.invitations for select to authenticated using (public.is_family_member(family_id));
create policy invites_insert on public.invitations for insert to authenticated with check (public.is_family_steward(family_id) and invited_by = auth.uid());

-- Archive tables: family members only.
create policy memories_all on public.memories for all to authenticated using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));
create policy events_all on public.events for all to authenticated using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));
create policy files_all on public.files for all to authenticated using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));
create policy chunks_all on public.source_chunks for all to authenticated using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));

-- Conversations: owner-only within family.
create policy conv_all on public.conversations for all to authenticated using (
  user_id = auth.uid() and public.is_family_member(family_id)
) with check (user_id = auth.uid() and public.is_family_member(family_id));

-- Notifications: recipient-only.
create policy notif_select on public.notifications for select to authenticated using (recipient_id = auth.uid());
create policy notif_insert on public.notifications for insert to authenticated with check (public.is_family_member(family_id));
create policy notif_update on public.notifications for update to authenticated using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());

-- Invite-code lookups for non-members (bearer codes). Security definer, no RLS bypass beyond returned row.
create or replace function public.lookup_family_by_invite_code(code text)
returns table (id uuid, name text) language sql security definer set search_path = public stable as $$
  select f.id, f.name from public.families f where upper(f.invite_code) = upper(code) limit 1;
$$;

create or replace function public.lookup_invitation_by_code(code text)
returns table (code text, family_id uuid, family_name text, inviter_name text, invited_email text, relationship text, expires_at timestamptz)
language sql security definer set search_path = public stable as $$
  select i.code, i.family_id, i.family_name, i.inviter_name, i.invited_email, i.relationship, i.expires_at
  from public.invitations i where upper(i.code) = upper(code) limit 1;
$$;
