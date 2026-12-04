-- Enrollment date an admin can set on a student (Students > Edit). Blank = the
-- day they were first added to a class. Invoice sync uses it in place of that day.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS enrollment_date date;
