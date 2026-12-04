-- On/off switch for notification emails (Settings > Email Templates).
-- Password reset emails are not affected.
ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS email_notifications_enabled boolean NOT NULL DEFAULT true;
