-- Rezepte Sammler: Grundschema
-- Gemeinsame Sammlung für alle angemeldeten Nutzer, jedes Rezept merkt sich "hinzugefügt von".
-- Der Import-Dienst (worker/) arbeitet mit dem service_role-Schlüssel und umgeht RLS.

-- ---------------------------------------------------------------------------
-- Typen
-- ---------------------------------------------------------------------------
create type public.recipe_category as enum ('kochen', 'backen');
create type public.recipe_platform as enum ('instagram', 'facebook', 'andere');
create type public.import_status as enum ('wartend', 'laeuft', 'fertig', 'fehler');

-- ---------------------------------------------------------------------------
-- Profile (ein Eintrag pro Login)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  created_at   timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Rezepte
-- ---------------------------------------------------------------------------
-- array_to_string ist nur STABLE; für die Suchspalte brauchen wir eine IMMUTABLE-Variante
create or replace function public.tags_to_text(tags text[])
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$ select coalesce(array_to_string(tags, ' '), '') $$;

create table public.recipes (
  id                uuid primary key default gen_random_uuid(),

  -- Quelle
  source_url        text not null,
  source_url_key    text not null unique,          -- normalisierter Link, verhindert Dubletten
  platform          public.recipe_platform not null default 'andere',
  source_author     text,                          -- Kanal / Account des Reels
  source_title      text,

  -- Rezept (immer auf Deutsch)
  title             text not null,
  summary           text,
  category          public.recipe_category not null,
  servings          text,                          -- z. B. "4 Portionen", "1 Blech", "6–8 Stück"
  prep_minutes      integer check (prep_minutes is null or prep_minutes >= 0),
  total_minutes     integer check (total_minutes is null or total_minutes >= 0),
  -- [{ "title": "Teig", "items": [{ "amount": "500", "unit": "g", "name": "Mehl", "note": null }] }]
  ingredient_groups jsonb not null default '[]'::jsonb check (jsonb_typeof(ingredient_groups) = 'array'),
  -- ["Ofen auf 180 °C vorheizen.", ...]
  steps             jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  tags              text[] not null default '{}',
  original_language text,                          -- ISO-Code, z. B. "de", "en"

  -- Qualität
  needs_review      boolean not null default false,  -- "unvollständig, bitte prüfen"
  review_notes      text[] not null default '{}',    -- Hinweise, z. B. Abweichung Caption ↔ Video

  -- Medien und Rohdaten
  image_path        text,                          -- Pfad im Storage-Bucket "rezept-bilder"
  caption_raw       text,
  transcript_raw    text,
  ai_model          text,

  -- Verwaltung
  added_by          uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  search            tsvector generated always as (
    setweight(to_tsvector('german', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('german', public.tags_to_text(tags)), 'B') ||
    setweight(to_tsvector('german', coalesce(summary, '')), 'C') ||
    setweight(to_tsvector('german', coalesce(ingredient_groups::text, '')), 'C')
  ) stored
);

create index recipes_category_created_idx on public.recipes (category, created_at desc);
create index recipes_added_by_idx on public.recipes (added_by);
create index recipes_search_idx on public.recipes using gin (search);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger recipes_set_updated_at
  before update on public.recipes
  for each row execute function public.set_updated_at();

-- Favoriten sind pro Person
create table public.favorites (
  user_id    uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  recipe_id  uuid not null references public.recipes (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, recipe_id)
);

-- ---------------------------------------------------------------------------
-- Import-Aufträge: die App legt einen Auftrag an, der Worker arbeitet ihn ab
-- ---------------------------------------------------------------------------
create table public.import_jobs (
  id            uuid primary key default gen_random_uuid(),
  url           text not null check (url ~* '^https?://'),
  status        public.import_status not null default 'wartend',
  progress      text,                              -- z. B. "Ton wird transkribiert"
  error         text,
  recipe_id     uuid references public.recipes (id) on delete set null,
  category_hint public.recipe_category,            -- optional: Nutzer gibt Kategorie vor
  requested_by  uuid references public.profiles (id) on delete set null default auth.uid(),
  attempts      integer not null default 0,
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  finished_at   timestamptz
);

create index import_jobs_status_created_idx on public.import_jobs (status, created_at);
create index import_jobs_requested_by_idx on public.import_jobs (requested_by, created_at desc);

-- Holt den ältesten wartenden Auftrag und sperrt ihn (mehrere Worker möglich).
-- Hängengebliebene Aufträge (> 45 Min. "laeuft", lokale KI auf CPU kann dauern) werden erneut versucht, maximal 3 Versuche.
create or replace function public.claim_import_job()
returns setof public.import_jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.import_jobs
     set status = 'fehler',
         error = coalesce(error, 'Abbruch nach mehreren Versuchen'),
         finished_at = now()
   where status = 'laeuft'
     and started_at < now() - interval '45 minutes'
     and attempts >= 3;

  return query
  update public.import_jobs j
     set status = 'laeuft',
         started_at = now(),
         attempts = j.attempts + 1,
         progress = 'Gestartet',
         error = null
   where j.id = (
     select id
       from public.import_jobs
      where status = 'wartend'
         or (status = 'laeuft' and started_at < now() - interval '45 minutes')
      order by created_at
      limit 1
      for update skip locked
   )
  returning j.*;
end;
$$;

revoke all on function public.claim_import_job() from public, anon, authenticated;
grant execute on function public.claim_import_job() to service_role;

-- Fehlgeschlagenen Auftrag neu anstoßen (aus der App)
create or replace function public.retry_import_job(job_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.import_jobs
     set status = 'wartend', error = null, progress = null, attempts = 0,
         started_at = null, finished_at = null
   where id = job_id and status = 'fehler';
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles    enable row level security;
alter table public.recipes     enable row level security;
alter table public.favorites   enable row level security;
alter table public.import_jobs enable row level security;

-- Profile: alle Angemeldeten sehen die Namen, jeder ändert nur sein eigenes
create policy "profiles_select" on public.profiles
  for select to authenticated using (true);
create policy "profiles_update_own" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Rezepte: gemeinsame Sammlung. Alle lesen und bearbeiten, löschen nur wer es hinzugefügt hat.
create policy "recipes_select" on public.recipes
  for select to authenticated using (true);
create policy "recipes_insert" on public.recipes
  for insert to authenticated with check (added_by = (select auth.uid()));
create policy "recipes_update" on public.recipes
  for update to authenticated using (true) with check (true);
create policy "recipes_delete_own" on public.recipes
  for delete to authenticated using (added_by = (select auth.uid()));

-- Favoriten: nur die eigenen
create policy "favorites_own" on public.favorites
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Import-Aufträge: alle sehen alle (kleiner Kreis), anlegen nur für sich selbst
create policy "import_jobs_select" on public.import_jobs
  for select to authenticated using (true);
create policy "import_jobs_insert_own" on public.import_jobs
  for insert to authenticated
  with check (requested_by = (select auth.uid()) and status = 'wartend');
create policy "import_jobs_update_own" on public.import_jobs
  for update to authenticated
  using (requested_by = (select auth.uid())) with check (requested_by = (select auth.uid()));
create policy "import_jobs_delete_own" on public.import_jobs
  for delete to authenticated using (requested_by = (select auth.uid()));

-- Spalten, die nur der Worker setzen darf, für normale Nutzer sperren
revoke update on public.import_jobs from authenticated;
grant update (status, error, progress, attempts, started_at, finished_at) on public.import_jobs to authenticated;
-- (retry_import_job setzt nur diese Spalten; recipe_id und url bleiben dem Worker vorbehalten)

-- ---------------------------------------------------------------------------
-- Storage: Bilder privat, nur für Angemeldete lesbar
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rezept-bilder', 'rezept-bilder', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "rezept_bilder_select" on storage.objects
  for select to authenticated using (bucket_id = 'rezept-bilder');
create policy "rezept_bilder_insert" on storage.objects
  for insert to authenticated with check (bucket_id = 'rezept-bilder');
create policy "rezept_bilder_update" on storage.objects
  for update to authenticated using (bucket_id = 'rezept-bilder');

-- ---------------------------------------------------------------------------
-- Realtime: App sieht Import-Fortschritt und neue Rezepte sofort
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table public.import_jobs;
alter publication supabase_realtime add table public.recipes;
