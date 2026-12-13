-- 0022: saved call transcripts (text only, never audio), and who may read other agents' transcripts.
-- Numbers are masked by the API before a line is written. Lines older than 90 days are removed by the API.

CREATE TABLE IF NOT EXISTS call_transcript_lines (
  id              CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id       CHAR(36) CHARACTER SET ascii NOT NULL,
  call_session_id CHAR(36) CHARACTER SET ascii NOT NULL,
  speaker         VARCHAR(8) CHARACTER SET ascii NOT NULL,
  sequence        INT NOT NULL,
  start_ms        INT NOT NULL,
  end_ms          INT NOT NULL,
  text            VARCHAR(2000) NOT NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  -- a batch sent twice adds nothing the second time
  UNIQUE KEY uq_ctl_line (tenant_id, call_session_id, speaker, sequence),
  KEY ix_ctl_age (tenant_id, created_at),
  CONSTRAINT fk_ctl_call FOREIGN KEY (tenant_id, call_session_id) REFERENCES call_sessions (tenant_id, id) ON DELETE CASCADE
);

INSERT IGNORE INTO permissions (`key`, description) VALUES ('transcripts:read_all', 'Read the transcripts of every agent''s calls');

INSERT IGNORE INTO role_permissions (tenant_id, role_id, permission_key)
SELECT r.tenant_id, r.id, 'transcripts:read_all' FROM roles r WHERE r.`key` IN ('tenant_admin', 'supervisor') AND r.is_system = 1;
