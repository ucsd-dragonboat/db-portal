-- "Leave as early as possible" days (e.g. a team retreat): members give the absolute
-- earliest time they can leave, and the carpool gets every car out as early as it can.
-- Existing days keep today's behaviour.
alter table public.events
  add column if not exists leave_asap boolean not null default false,
  -- Latest a car should arrive (leave_asap days); null = no limit. starts_at is the earliest.
  add column if not exists arrive_by timestamptz,
  -- Whether the day's drives count in the driver statistics. Every existing day counts.
  add column if not exists driver_stats boolean not null default true;

-- Local time of day, as the member typed it.
alter table public.rsvps add column if not exists earliest_leave time;

notify pgrst, 'reload schema';
