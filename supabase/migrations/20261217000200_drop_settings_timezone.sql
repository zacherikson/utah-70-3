-- App uses the phone's local date; no stored timezone.
alter table public.settings drop column if exists timezone;
