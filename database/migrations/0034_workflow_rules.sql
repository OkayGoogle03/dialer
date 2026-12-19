-- "When an outcome is saved on a lead, then do this": plan a callback, change the status, or tell the supervisors.
CREATE TABLE IF NOT EXISTS workflow_rules (
  id             CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id      CHAR(36) CHARACTER SET ascii NOT NULL,
  name           VARCHAR(80) NOT NULL,
  disposition_id CHAR(36) CHARACTER SET ascii NOT NULL,
  action         VARCHAR(10) CHARACTER SET ascii NOT NULL,
  callback_hours INT NULL,
  status         VARCHAR(20) CHARACTER SET ascii NULL,
  message        VARCHAR(200) NULL,
  active         TINYINT(1) NOT NULL DEFAULT 1,
  created_by     CHAR(36) CHARACTER SET ascii NULL,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_wfr_disposition (tenant_id, disposition_id, active)
);

-- what a "tell the supervisors" rule leaves behind until someone marks it done
CREATE TABLE IF NOT EXISTS workflow_notices (
  id          CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id   CHAR(36) CHARACTER SET ascii NOT NULL,
  lead_id     CHAR(36) CHARACTER SET ascii NOT NULL,
  rule_name   VARCHAR(80) NOT NULL,
  message     VARCHAR(200) NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  resolved_at DATETIME(3) NULL,
  resolved_by CHAR(36) CHARACTER SET ascii NULL,
  KEY ix_wfn_open (tenant_id, resolved_at, created_at)
);
