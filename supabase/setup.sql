-- =====================================================================
-- Callisto: database setup for Supabase
-- Run once: Supabase dashboard -> SQL Editor -> New query -> paste all -> Run.
-- Safe to run again: it only creates what is missing and replaces functions.
-- =====================================================================

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- ---------------------------------------------------------------------
-- Projects
-- ---------------------------------------------------------------------
create table if not exists public.projects (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  owner_login   text not null default '',          -- GitHub username of the person who added it
  owner_verified boolean not null default false,   -- their GitHub username owns the repository
  source        text not null check (source in ('github', 'gitlab', 'other')),
  repo          text not null default '',          -- "owner/name" for GitHub and GitLab
  url           text not null check (url ~* '^https?://[^\s]+$' and char_length(url) <= 300),
  -- one pin per project: same link regardless of case, "www.", ".git" or trailing slashes
  url_key       text generated always as (
                  lower(regexp_replace(regexp_replace(url, '^https?://(www\.)?', '', 'i'), '(\.git)?/*([?#].*)?$', ''))
                ) stored unique,
  name          text not null check (char_length(name) between 1 and 80),
  description   text not null default '' check (char_length(description) <= 300),
  language      text not null default '' check (char_length(language) <= 40),
  -- avatars only from known image hosts, so a pin can't load an arbitrary tracking image
  avatar        text not null default '' check (
                  avatar = '' or avatar ~ '^https://(avatars\.githubusercontent\.com|gitlab\.com|secure\.gravatar\.com)/'),
  stars         integer not null default 0,        -- filled in by the server, never by the browser
  shines        integer not null default 0,        -- kept in step with the shines table
  lat           double precision not null check (lat between -90 and 90),
  lng           double precision not null check (lng between -180 and 180),
  hidden        boolean not null default false,    -- set to true in the Table Editor to take a pin down
  created_at    timestamptz not null default now(),
  checked_at    timestamptz                        -- last time stars were fetched
);

-- a short pitch written by the owner ("what it is and who it is for"), shown in the feed
alter table public.projects add column if not exists pitch text not null default '' check (char_length(pitch) <= 200);

create index if not exists projects_owner_idx on public.projects (owner_id);
create index if not exists projects_checked_idx on public.projects (checked_at nulls first);

-- Before a project is saved: trust nothing the browser sent about owner, stars or shines.
create or replace function public.projects_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  login text;
  recent int;
  total int;
begin
  if uid is null then
    raise exception 'Sign in to add a project.' using errcode = '42501';
  end if;

  select coalesce(u.raw_user_meta_data ->> 'user_name', u.raw_user_meta_data ->> 'preferred_username', '')
    into login from auth.users u where u.id = uid;

  select count(*), count(*) filter (where p.created_at > now() - interval '1 hour')
    into total, recent from public.projects p where p.owner_id = uid;
  if total >= 10 then
    raise exception 'You can have at most 10 projects on the map. Remove one to add another.' using errcode = 'P0001';
  end if;
  if recent >= 5 then
    raise exception 'Too many projects added in the last hour. Try again later.' using errcode = 'P0001';
  end if;

  new.owner_id       := uid;
  new.owner_login    := login;
  new.stars          := 0;
  new.shines         := 0;
  new.hidden         := false;
  new.created_at     := now();
  new.checked_at     := null;
  -- about 10 km: enough to place a glow, not enough to find a house
  new.pitch          := btrim(coalesce(new.pitch, ''));
  new.lat            := round(new.lat::numeric, 1);
  new.lng            := round(new.lng::numeric, 1);

  -- derive the repository from the link instead of trusting the browser
  if new.source <> 'github' then
    -- for now only GitHub repositories, where ownership can be checked
    raise exception 'For now, only GitHub repositories you own can be added.' using errcode = 'P0001';
  end if;
  new.repo := substring(new.url from '(?i)^https?://(?:www\.)?github\.com/([^/?#]+/[^/?#]+)');
  new.repo := regexp_replace(coalesce(new.repo, ''), '\.git$', '');
  if new.repo = '' then
    raise exception 'That does not look like a GitHub repository link.' using errcode = 'P0001';
  end if;
  -- for now the person adding it must own the repository
  -- (organization repositories are not supported yet)
  if login = '' then
    raise exception 'Could not read your GitHub username. Sign out and sign in again.' using errcode = 'P0001';
  end if;
  if lower(split_part(new.repo, '/', 1)) <> lower(login) then
    raise exception 'You can only add your own repositories (github.com/%/...).', login using errcode = 'P0001';
  end if;
  new.owner_verified := true;
  return new;
end;
$$;

drop trigger if exists projects_before_insert on public.projects;
create trigger projects_before_insert
  before insert on public.projects
  for each row execute function public.projects_before_insert();

-- ---------------------------------------------------------------------
-- Shines (likes): one per person per project
-- ---------------------------------------------------------------------
create table if not exists public.shines (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create or replace function public.shines_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to shine a project.' using errcode = '42501';
  end if;
  new.user_id := auth.uid();
  new.created_at := now();
  if exists (select 1 from public.projects p where p.id = new.project_id and p.owner_id = new.user_id) then
    raise exception 'You can''t shine your own project.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists shines_before_insert on public.shines;
create trigger shines_before_insert
  before insert on public.shines
  for each row execute function public.shines_before_insert();

-- keep projects.shines equal to the number of rows in shines
create or replace function public.shines_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.projects set shines = shines + 1 where id = new.project_id;
  elsif tg_op = 'DELETE' then
    update public.projects set shines = greatest(shines - 1, 0) where id = old.project_id;
  end if;
  return null;
end;
$$;

drop trigger if exists shines_count on public.shines;
create trigger shines_count
  after insert or delete on public.shines
  for each row execute function public.shines_count();

-- ---------------------------------------------------------------------
-- Who may do what (Row Level Security)
-- ---------------------------------------------------------------------
alter table public.projects enable row level security;
alter table public.shines enable row level security;

drop policy if exists "anyone can see visible projects" on public.projects;
create policy "anyone can see visible projects" on public.projects
  for select using (not hidden);

drop policy if exists "signed-in people add their own projects" on public.projects;
create policy "signed-in people add their own projects" on public.projects
  for insert to authenticated with check (owner_id = auth.uid());

drop policy if exists "people edit the pitch of their own projects" on public.projects;
create policy "people edit the pitch of their own projects" on public.projects
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "people remove their own projects" on public.projects;
create policy "people remove their own projects" on public.projects
  for delete to authenticated using (owner_id = auth.uid());

-- shines: you only see your own (the count is public on projects)
drop policy if exists "see own shines" on public.shines;
create policy "see own shines" on public.shines
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "add own shines" on public.shines;
create policy "add own shines" on public.shines
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "remove own shines" on public.shines;
create policy "remove own shines" on public.shines
  for delete to authenticated using (user_id = auth.uid());

-- no client may change stars, shines or anything else directly: those only change through
-- the server. The one exception is the pitch of your own project.
revoke all on public.projects from anon, authenticated;
revoke all on public.shines from anon, authenticated;
grant select on public.projects to anon, authenticated;
grant insert (source, url, name, description, pitch, language, avatar, lat, lng) on public.projects to authenticated;
grant update (pitch) on public.projects to authenticated;
grant delete on public.projects to authenticated;
grant select, insert (project_id), delete on public.shines to authenticated;

-- live updates: new pins appear for everyone without a reload
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'projects'
  ) then
    alter publication supabase_realtime add table public.projects;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Stars: fetched by the server from GitHub / GitLab, never by the browser
-- ---------------------------------------------------------------------
create table if not exists public.star_requests (
  request_id bigint primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.star_requests enable row level security; -- no policies: invisible to browsers
revoke all on public.star_requests from anon, authenticated;

-- ask GitHub/GitLab for one project's stars (the answer is collected later)
create or replace function public.request_stars(p public.projects)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  token text;
  headers jsonb := jsonb_build_object('User-Agent', 'callisto-map', 'Accept', 'application/json');
  rid bigint;
begin
  if p.source = 'github' and p.repo <> '' then
    -- optional: a GitHub token in Vault named github_token raises the limit from 60 to 5,000 lookups an hour
    begin
      select decrypted_secret into token from vault.decrypted_secrets where name = 'github_token' limit 1;
    exception when others then
      token := null;
    end;
    if token is not null then
      headers := headers || jsonb_build_object('Authorization', 'Bearer ' || token);
    end if;
    rid := net.http_get(url := 'https://api.github.com/repos/' || p.repo, headers := headers);
  elsif p.source = 'gitlab' and p.repo <> '' then
    rid := net.http_get(url := 'https://gitlab.com/api/v4/projects/' || replace(p.repo, '/', '%2F'), headers := headers);
  else
    return;
  end if;
  insert into public.star_requests (request_id, project_id) values (rid, p.id) on conflict do nothing;
end;
$$;

-- new projects get their stars looked up straight away
create or replace function public.projects_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.request_stars(new);
  return null;
end;
$$;

drop trigger if exists projects_after_insert on public.projects;
create trigger projects_after_insert
  after insert on public.projects
  for each row execute function public.projects_after_insert();

-- read answers that have arrived, then ask about the projects checked longest ago
create or replace function public.sync_stars()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  body jsonb;
begin
  for r in
    select sr.request_id, sr.project_id, resp.status_code, resp.content
    from public.star_requests sr
    join net._http_response resp on resp.id = sr.request_id
  loop
    if r.status_code = 200 then
      begin
        body := r.content::jsonb;
        update public.projects
          set stars = coalesce((body ->> 'stargazers_count')::int, (body ->> 'star_count')::int, stars),
              checked_at = now()
          where id = r.project_id;
      exception when others then
        null; -- unreadable answer: try again next round
      end;
    elsif r.status_code = 404 then
      -- repository deleted or made private: keep the pin, stop counting stars
      update public.projects set stars = 0, checked_at = now() where id = r.project_id;
    end if;
    delete from public.star_requests where request_id = r.request_id;
  end loop;

  -- requests that never got an answer
  delete from public.star_requests where created_at < now() - interval '1 hour';

  -- refresh up to 25 projects not checked in the last 6 hours
  perform public.request_stars(p)
  from public.projects p
  where p.source in ('github', 'gitlab')
    and (p.checked_at is null or p.checked_at < now() - interval '6 hours')
    and not exists (select 1 from public.star_requests sr where sr.project_id = p.id)
  order by p.checked_at nulls first
  limit 25;
end;
$$;

revoke execute on function public.request_stars(public.projects) from public, anon, authenticated;
revoke execute on function public.sync_stars() from public, anon, authenticated;
revoke execute on function public.projects_before_insert() from public, anon, authenticated;
revoke execute on function public.projects_after_insert() from public, anon, authenticated;
revoke execute on function public.shines_before_insert() from public, anon, authenticated;
revoke execute on function public.shines_count() from public, anon, authenticated;

-- every 5 minutes
select cron.schedule('callisto-stars', '*/5 * * * *', 'select public.sync_stars()');

-- ---------------------------------------------------------------------
-- Reports: signed-in people can flag a project. Only you (the dashboard)
-- can read them: see the "reported_projects" view in the Table Editor.
-- Five reports from different people hide the project until you look at it
-- (set hidden back to false to restore it).
-- ---------------------------------------------------------------------
create table if not exists public.reports (
  id          bigint generated always as identity primary key,
  project_id  uuid not null references public.projects (id) on delete cascade,
  reporter_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  reason      text not null check (reason in ('spam', 'offensive', 'not-theirs', 'other')),
  note        text not null default '' check (char_length(note) <= 300),
  created_at  timestamptz not null default now(),
  unique (project_id, reporter_id)
);
create index if not exists reports_project_idx on public.reports (project_id);

alter table public.reports enable row level security;
drop policy if exists "signed-in people report projects" on public.reports;
create policy "signed-in people report projects" on public.reports
  for insert to authenticated with check (reporter_id = auth.uid());
revoke all on public.reports from anon, authenticated;
grant insert (project_id, reason, note) on public.reports to authenticated;

create or replace function public.reports_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in to report a project.' using errcode = '42501';
  end if;
  new.reporter_id := uid;
  new.created_at := now();
  new.note := btrim(coalesce(new.note, ''));
  if exists (select 1 from public.projects p where p.id = new.project_id and p.owner_id = uid) then
    raise exception 'You can''t report your own project.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.reports r where r.reporter_id = uid and r.created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many reports today. Try again tomorrow.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists reports_before_insert on public.reports;
create trigger reports_before_insert before insert on public.reports
  for each row execute function public.reports_before_insert();

create or replace function public.reports_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.reports r where r.project_id = new.project_id) >= 5 then
    update public.projects set hidden = true where id = new.project_id;
  end if;
  return null;
end;
$$;
drop trigger if exists reports_after_insert on public.reports;
create trigger reports_after_insert after insert on public.reports
  for each row execute function public.reports_after_insert();

revoke execute on function public.reports_before_insert() from public, anon, authenticated;
revoke execute on function public.reports_after_insert() from public, anon, authenticated;

-- for you, in the Table Editor: most-reported first
create or replace view public.reported_projects with (security_invoker = true) as
  select p.id, p.repo, p.url, p.owner_login, p.hidden,
         count(r.id) as reports,
         array_agg(distinct r.reason) as reasons,
         array_remove(array_agg(nullif(r.note, '')), null) as notes,
         max(r.created_at) as last_report
  from public.reports r
  join public.projects p on p.id = r.project_id
  group by p.id
  order by count(r.id) desc, max(r.created_at) desc;
revoke all on public.reported_projects from anon, authenticated;

-- ---------------------------------------------------------------------
-- Failed add attempts: when a signed-in person tries to add a project and
-- it doesn't work, the site writes down who, which link and what error they
-- saw. Only you can read it: open "add_failures" in the Table Editor.
-- (People who can't reach the database at all can't be recorded here.)
-- ---------------------------------------------------------------------
create table if not exists public.add_failures (
  id         bigint generated always as identity primary key,
  user_id    uuid default auth.uid() references auth.users (id) on delete cascade,
  login      text not null default '',
  url        text not null default '' check (char_length(url) <= 300),
  error      text not null default '' check (char_length(error) <= 300),
  stage      text not null default 'other' check (stage in ('fetch', 'save', 'other')),
  created_at timestamptz not null default now()
);
create index if not exists add_failures_created_idx on public.add_failures (created_at desc);

alter table public.add_failures enable row level security;
drop policy if exists "signed-in people log their own failures" on public.add_failures;
create policy "signed-in people log their own failures" on public.add_failures
  for insert to authenticated with check (user_id = auth.uid());
revoke all on public.add_failures from anon, authenticated;
grant insert (url, error, stage) on public.add_failures to authenticated;

create or replace function public.add_failures_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  -- quietly drop anything past 30 a day per person, so nobody can flood it
  if (select count(*) from public.add_failures f where f.user_id = uid and f.created_at > now() - interval '1 day') >= 30 then
    return null;
  end if;
  new.user_id := uid;
  new.created_at := now();
  new.login := coalesce((select coalesce(u.raw_user_meta_data ->> 'user_name', u.raw_user_meta_data ->> 'preferred_username', '')
                         from auth.users u where u.id = uid), '');
  new.url := left(coalesce(new.url, ''), 300);
  new.error := left(coalesce(new.error, ''), 300);
  return new;
end;
$$;
drop trigger if exists add_failures_before_insert on public.add_failures;
create trigger add_failures_before_insert before insert on public.add_failures
  for each row execute function public.add_failures_before_insert();
revoke execute on function public.add_failures_before_insert() from public, anon, authenticated;
