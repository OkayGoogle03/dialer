-- 0023: talk measures and phrase alerts on transcribed calls. No call text is copied into these tables.

CREATE TABLE IF NOT EXISTS alert_phrases (
  id          CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id   CHAR(36) CHARACTER SET ascii NOT NULL,
  phrase      VARCHAR(100) NOT NULL,
  status      VARCHAR(8) CHARACTER SET ascii NOT NULL DEFAULT 'active',
  created_by  CHAR(36) CHARACTER SET ascii NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at  DATETIME(3) NULL,
  KEY ix_ap_tenant (tenant_id, status),
  UNIQUE KEY uq_ap_id (tenant_id, id),
  CONSTRAINT fk_ap_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS call_alerts (
  id              CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id       CHAR(36) CHARACTER SET ascii NOT NULL,
  call_session_id CHAR(36) CHARACTER SET ascii NOT NULL,
  phrase_id       CHAR(36) CHARACTER SET ascii NOT NULL,
  speaker         VARCHAR(8) CHARACTER SET ascii NOT NULL,
  start_ms        INT NOT NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_ca_hit (tenant_id, call_session_id, phrase_id, speaker, start_ms),
  KEY ix_ca_age (tenant_id, created_at),
  CONSTRAINT fk_ca_call FOREIGN KEY (tenant_id, call_session_id) REFERENCES call_sessions (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_ca_phrase FOREIGN KEY (tenant_id, phrase_id) REFERENCES alert_phrases (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS call_metrics (
  tenant_id        CHAR(36) CHARACTER SET ascii NOT NULL,
  call_session_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  agent_talk_ms    INT NOT NULL,
  customer_talk_ms INT NOT NULL,
  silence_count    INT NOT NULL,
  silence_ms       INT NOT NULL,
  overlap_count    INT NOT NULL,
  overlap_ms       INT NOT NULL,
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, call_session_id),
  CONSTRAINT fk_cm_call FOREIGN KEY (tenant_id, call_session_id) REFERENCES call_sessions (tenant_id, id) ON DELETE CASCADE
);
