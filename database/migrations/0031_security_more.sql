-- 0031: more security choices for a company, and when a person last chose their password.
-- Nothing behaves differently until an administrator changes a choice: no inactivity limit, no address list,
-- passwords of at least 12 characters (as before) that never have to be changed.

ALTER TABLE security_settings
  ADD COLUMN idle_minutes INT NOT NULL DEFAULT 0,
  ADD COLUMN ip_allowlist TEXT NULL,
  ADD COLUMN password_min_length INT NOT NULL DEFAULT 12,
  ADD COLUMN password_max_age_days INT NOT NULL DEFAULT 0;

-- empty for passwords set before this change: then the account's creation time counts
ALTER TABLE users
  ADD COLUMN password_changed_at DATETIME(3) NULL;
