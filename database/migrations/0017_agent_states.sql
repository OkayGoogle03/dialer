-- 0017: what each agent is doing right now, and a log of every change (for the login, break and productivity reports).

CREATE TABLE IF NOT EXISTS agent_states (
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  state      VARCHAR(20) CHARACTER SET ascii NOT NULL DEFAULT 'logged_out',
  since      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT fk_as_user FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS agent_state_log (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  state      VARCHAR(20) CHARACTER SET ascii NOT NULL,
  started_at DATETIME(3) NOT NULL,
  ended_at   DATETIME(3) NULL,
  KEY ix_asl_user (tenant_id, user_id, started_at),
  KEY ix_asl_time (tenant_id, started_at),
  CONSTRAINT fk_asl_user FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
