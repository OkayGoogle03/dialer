-- 0021: which companies may use live call transcription, and in which languages. Off unless a row says otherwise.
-- The API's own database user can only read this table: a company cannot switch the feature on for itself (the platform admin does,
-- because every minute of speech-to-text is paid for by the platform).

CREATE TABLE IF NOT EXISTS transcription_settings (
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  enabled    TINYINT(1) NOT NULL DEFAULT 0,
  languages  VARCHAR(40) CHARACTER SET ascii NOT NULL DEFAULT 'en,hi',
  updated_by CHAR(36) CHARACTER SET ascii NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_ts_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);
