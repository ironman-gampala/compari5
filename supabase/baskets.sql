create table if not exists compari5_baskets (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text not null unique,
  location jsonb,
  items jsonb not null,
  saved_at timestamptz not null default now()
);

create unique index if not exists compari5_baskets_name_key_idx
  on compari5_baskets (name_key);
