-- 0026: dialing rules for campaigns, attempt counts on leads, and skills.
-- Every new column is empty or zero for what exists, so no campaign or lead behaves differently until a rule is set.
-- An attempt is a call outcome the agent recorded for a lead.

ALTER TABLE campaigns
  ADD COLUMN max_attempts INT NULL,
  ADD COLUMN max_attempts_per_day INT NULL,
  ADD COLUMN max_days_after_first INT NULL,
  ADD COLUMN min_gap_minutes INT NULL,
  ADD COLUMN when_exhausted VARCHAR(10) CHARACTER SET ascii NOT NULL DEFAULT 'expired',
  ADD COLUMN skill_id CHAR(36) CHARACTER SET ascii NULL;

ALTER TABLE leads
  ADD COLUMN attempts INT NOT NULL DEFAULT 0,
  ADD COLUMN first_attempt_at DATETIME(3) NULL,
  ADD COLUMN last_attempt_at DATETIME(3) NULL,
  ADD COLUMN day_attempts INT NOT NULL DEFAULT 0,
  ADD COLUMN day_attempts_on CHAR(10) CHARACTER SET ascii NULL;

-- what an agent is able to handle; a campaign may ask for one
CREATE TABLE IF NOT EXISTS skills (
  id            CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id     CHAR(36) CHARACTER SET ascii NOT NULL,
  name          VARCHAR(80) COLLATE utf8mb4_general_ci NOT NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at    DATETIME(3) NULL,
  record_status TINYINT AS (IF(deleted_at IS NULL, 1, 0)) VIRTUAL,
  live          TINYINT AS (IF(deleted_at IS NULL, 1, NULL)) VIRTUAL,
  UNIQUE KEY uq_skill_tenant_id (tenant_id, id),
  UNIQUE KEY uq_skill_tenant_name (tenant_id, name, live),
  CONSTRAINT fk_skill_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_skills (
  tenant_id CHAR(36) CHARACTER SET ascii NOT NULL,
  skill_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id   CHAR(36) CHARACTER SET ascii NOT NULL,
  PRIMARY KEY (skill_id, user_id),
  KEY ix_us_user (tenant_id, user_id),
  CONSTRAINT fk_us_skill FOREIGN KEY (tenant_id, skill_id) REFERENCES skills (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_us_user FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
