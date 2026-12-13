-- Statistics → Driver Statistics: the gas fund an admin is splitting between drivers.
-- Each driver's estimated payout is their share of the team's times / distance driven × this.
-- Everyone on the team can see it (orgs member read, 0001); only admins update it.
alter table public.organizations
  add column if not exists gas_fund numeric check (gas_fund >= 0);
