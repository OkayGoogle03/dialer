-- Dial prefixes every company sees, on top of the ones it saves itself. Static data, loaded by hand, so there is no tenant_id.
CREATE TABLE IF NOT EXISTS shared_dial_prefixes (
  prefix     VARCHAR(6) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  label      VARCHAR(100) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
);
