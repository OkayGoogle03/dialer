-- 0030: two-step login (a code from an authenticator app) and a company's security choices.
-- A user's secret is stored encrypted. A code can be used once. Recovery codes are stored only as hashes.
-- Every choice is off until an administrator turns it on.

CREATE TABLE IF NOT EXISTS user_two_step (
  tenant_id       CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id         CHAR(36) CHARACTER SET ascii NOT NULL,
  secret_enc      VARCHAR(255) CHARACTER SET ascii NOT NULL,
  confirmed_at    DATETIME(3) NULL,
  last_step       BIGINT NOT NULL DEFAULT 0,
  recovery_hashes TEXT NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT fk_uts_user FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS security_settings (
  tenant_id        CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  require_two_step TINYINT(1) NOT NULL DEFAULT 0,
  mask_numbers     TINYINT(1) NOT NULL DEFAULT 0,
  auto_score_calls TINYINT(1) NOT NULL DEFAULT 0,
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_secs_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);
