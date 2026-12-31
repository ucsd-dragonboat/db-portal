-- Form banner (Google Forms-style header): a colour for the title card's top band and/or
-- an image shown above it. Shape: {"color": "#rrggbb", "image": "<org_id>/<uuid>.<ext>"}.
alter table public.forms add column if not exists banner jsonb;

-- Banner images are public (anyone with the form link sees them, like the /f/ page).
-- No storage policies: uploads go through a signed upload URL the app hands to admins only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('form-banners', 'form-banners', true, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do nothing;
