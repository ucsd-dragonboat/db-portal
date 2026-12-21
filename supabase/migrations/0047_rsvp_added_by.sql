-- An admin can register a member for a day from the carpool builder (typing their
-- name in a TOTAL column). added_by records who did it, so only those RSVPs can be
-- taken back from the builder; once the member saves their own RSVP it's theirs.
alter table public.rsvps add column if not exists added_by uuid references public.profiles(id) on delete set null;

create or replace function public.rsvps_clear_added_by() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null and auth.uid() = new.user_id then
    new.added_by := null;
  end if;
  return new;
end $$;

drop trigger if exists rsvps_clear_added_by on public.rsvps;
create trigger rsvps_clear_added_by before insert or update on public.rsvps
  for each row execute function public.rsvps_clear_added_by();
