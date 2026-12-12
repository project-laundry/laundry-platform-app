-- Cleaners no longer choose pickup weekdays: missions are no longer assigned
-- automatically, every approved cleaner in the city sees every mission and
-- takes the ones that suit them.
ALTER TABLE public.cleaners DROP COLUMN weekly_schedule;
