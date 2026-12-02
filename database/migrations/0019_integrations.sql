-- 0019: connections to other systems (webhooks that are sent, and saved settings for SMS, email, CRM and recording storage) and a log of every delivery or test.
-- Passwords and signing secrets are saved encrypted (secret_enc) and are never sent back to the browser.

CREATE TABLE IF NOT EXISTS integrations (
  id                CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id         CHAR(36) CHARACTER SET ascii NOT NULL,
  kind              VARCHAR(12) CHARACTER SET ascii NOT NULL,
  name              VARCHAR(100) COLLATE utf8mb4_general_ci NOT NULL,
  status            VARCHAR(10) CHARACTER SET ascii NOT NULL DEFAULT 'active',
  config            JSON NULL,
  secret_enc        TEXT NULL,
  last_test_at      DATETIME(3) NULL,
  last_test_ok      TINYINT(1) NULL,
  last_test_message VARCHAR(300) NULL,
  created_by        CHAR(36) CHARACTER SET ascii NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at        DATETIME(3) NULL,
  record_status     TINYINT AS (IF(deleted_at IS NULL, 1, 0)) VIRTUAL,
  live              TINYINT AS (IF(deleted_at IS NULL, 1, NULL)) VIRTUAL,
  UNIQUE KEY uq_int_tenant_id (tenant_id, id),
  UNIQUE KEY uq_int_tenant_name (tenant_id, name, live),
  KEY ix_int_kind (tenant_id, kind, status),
  CONSTRAINT fk_int_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS integration_logs (
  id             CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id      CHAR(36) CHARACTER SET ascii NOT NULL,
  integration_id CHAR(36) CHARACTER SET ascii NOT NULL,
  event          VARCHAR(40) CHARACTER SET ascii NOT NULL,
  ok             TINYINT(1) NOT NULL,
  status_code    INT NULL,
  duration_ms    INT NULL,
  message        VARCHAR(300) NULL,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_il_integration (tenant_id, integration_id, created_at),
  CONSTRAINT fk_il_integration FOREIGN KEY (tenant_id, integration_id) REFERENCES integrations (tenant_id, id) ON DELETE CASCADE
);
