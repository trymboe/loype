-- Intervals.icu as a fallback activity source (it receives Garmin recordings
-- through Garmin's push integration, so it keeps working when Garmin's
-- Personal API is down). Additive: widens the provider check.

alter table public.raw_activity_sources drop constraint if exists raw_activity_sources_provider_check;
alter table public.raw_activity_sources
  add constraint raw_activity_sources_provider_check check (provider in ('garmin', 'upload', 'strava', 'intervals_icu'));
