-- 0028: quality scoring of transcribed calls. A company writes its own scorecard; each scored call keeps the score, the result of
-- every criterion (with the criterion's name as it was then) and the customer's mood, so an old score never changes when the
-- scorecard is edited later. Scoring reads saved transcript text only; no audio and no AI.

CREATE TABLE IF NOT EXISTS qa_criteria (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  name       VARCHAR(100) NOT NULL,
  kind       VARCHAR(12) CHARACTER SET ascii NOT NULL,
  phrases    TEXT NULL,
  place      VARCHAR(8) CHARACTER SET ascii NOT NULL DEFAULT 'any',
  seconds    INT NULL,
  min_value  INT NULL,
  max_value  INT NULL,
  weight     INT NOT NULL DEFAULT 10,
  sort_order INT NOT NULL DEFAULT 100,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_qc_tenant (tenant_id, sort_order),
  CONSTRAINT fk_qc_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS qa_evaluations (
  tenant_id       CHAR(36) CHARACTER SET ascii NOT NULL,
  call_session_id CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id         CHAR(36) CHARACTER SET ascii NULL,
  score           INT NOT NULL,
  sentiment       VARCHAR(10) CHARACTER SET ascii NOT NULL,
  positive_words  INT NOT NULL DEFAULT 0,
  negative_words  INT NOT NULL DEFAULT 0,
  results         JSON NOT NULL,
  evaluated_by    CHAR(36) CHARACTER SET ascii NULL,
  evaluated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, call_session_id),
  KEY ix_qe_time (tenant_id, evaluated_at),
  KEY ix_qe_user (tenant_id, user_id, evaluated_at),
  CONSTRAINT fk_qe_call FOREIGN KEY (tenant_id, call_session_id) REFERENCES call_sessions (tenant_id, id) ON DELETE CASCADE
);
