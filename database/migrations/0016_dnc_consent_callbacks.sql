-- 0016: Do Not Call list, consent ledger, DNC history and callbacks.
-- phone is stored in one normal form (see services/api/src/leads/phone.ts), so one person is one row.

CREATE TABLE IF NOT EXISTS dnc_numbers (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  phone      VARCHAR(20) CHARACTER SET ascii NOT NULL,
  reason     VARCHAR(300) NULL,
  source     VARCHAR(16) CHARACTER SET ascii NOT NULL DEFAULT 'manual',
  added_by   CHAR(36) CHARACTER SET ascii NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  record_status TINYINT AS (IF(deleted_at IS NULL, 1, 0)) VIRTUAL,
  live       TINYINT AS (IF(deleted_at IS NULL, 1, NULL)) VIRTUAL,
  UNIQUE KEY uq_dnc_tenant_id (tenant_id, id),
  UNIQUE KEY uq_dnc_tenant_phone (tenant_id, phone, live),
  CONSTRAINT fk_dnc_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

-- everything that happened to a number: added, removed, a call that was refused
CREATE TABLE IF NOT EXISTS dnc_history (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  phone      VARCHAR(20) CHARACTER SET ascii NOT NULL,
  action     VARCHAR(16) CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36) CHARACTER SET ascii NULL,
  detail     VARCHAR(300) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_dnch_phone (tenant_id, phone, created_at),
  KEY ix_dnch_time (tenant_id, created_at),
  CONSTRAINT fk_dnch_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

-- consent is a ledger: rows are only added, the newest row per number and type is the current state
CREATE TABLE IF NOT EXISTS consents (
  id          CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id   CHAR(36) CHARACTER SET ascii NOT NULL,
  phone       VARCHAR(20) CHARACTER SET ascii NOT NULL,
  type        VARCHAR(10) CHARACTER SET ascii NOT NULL,
  status      VARCHAR(10) CHARACTER SET ascii NOT NULL,
  source      VARCHAR(100) NOT NULL,
  note        VARCHAR(300) NULL,
  lead_id     CHAR(36) CHARACTER SET ascii NULL,
  recorded_by CHAR(36) CHARACTER SET ascii NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_consent_phone (tenant_id, phone, type, created_at),
  CONSTRAINT fk_consent_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE,
  CONSTRAINT fk_consent_lead FOREIGN KEY (tenant_id, lead_id) REFERENCES leads (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS callbacks (
  id           CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  lead_id      CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id      CHAR(36) CHARACTER SET ascii NULL,
  scheduled_at DATETIME(3) NOT NULL,
  status       VARCHAR(10) CHARACTER SET ascii NOT NULL DEFAULT 'pending',
  note         VARCHAR(300) NULL,
  created_by   CHAR(36) CHARACTER SET ascii NULL,
  completed_at DATETIME(3) NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_cb_tenant_id (tenant_id, id),
  KEY ix_cb_user (tenant_id, user_id, status, scheduled_at),
  KEY ix_cb_lead (tenant_id, lead_id, status),
  CONSTRAINT fk_cb_lead FOREIGN KEY (tenant_id, lead_id) REFERENCES leads (tenant_id, id),
  CONSTRAINT fk_cb_user FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
