-- Statistics → Driver Statistics: a short note under the gas fund (how it's split, when
-- it's paid out…). Everyone on the team can read it (orgs member read, 0001); admins edit it.
alter table public.organizations
  add column if not exists gas_fund_note text check (char_length(gas_fund_note) <= 2000);
