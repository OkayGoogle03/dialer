-- Reports e-mailed on a schedule, the company's knowledge base, and the company's own fields on leads.
CREATE TABLE IF NOT EXISTS report_schedules (
  id           CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  created_by   CHAR(36) CHARACTER SET ascii NOT NULL,
  name         VARCHAR(80) NOT NULL,
  report_key   VARCHAR(40) CHARACTER SET ascii NOT NULL,
  filters      VARCHAR(500) NOT NULL,
  format       VARCHAR(4) CHARACTER SET ascii NOT NULL,
  frequency    VARCHAR(7) CHARACTER SET ascii NOT NULL,
  recipients   VARCHAR(2000) NOT NULL,
  active       TINYINT(1) NOT NULL DEFAULT 1,
  next_run_at  DATETIME(3) NOT NULL,
  last_run_at  DATETIME(3) NULL,
  last_result  VARCHAR(200) NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_rs_due (active, next_run_at),
  KEY ix_rs_tenant (tenant_id, created_by)
);

CREATE TABLE IF NOT EXISTS kb_articles (
  id          CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id   CHAR(36) CHARACTER SET ascii NOT NULL,
  title       VARCHAR(150) NOT NULL,
  body        TEXT NOT NULL,
  tags        VARCHAR(200) NULL,
  active      TINYINT(1) NOT NULL DEFAULT 1,
  updated_by  CHAR(36) CHARACTER SET ascii NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_kb_tenant (tenant_id, active, title)
);

CREATE TABLE IF NOT EXISTS lead_fields (
  id          CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id   CHAR(36) CHARACTER SET ascii NOT NULL,
  field_key   VARCHAR(30) CHARACTER SET ascii NOT NULL,
  label       VARCHAR(60) NOT NULL,
  label_hi    VARCHAR(60) NULL,
  field_type  VARCHAR(6) CHARACTER SET ascii NOT NULL,
  choices     VARCHAR(1000) NULL,
  sort_order  INT NOT NULL DEFAULT 0,
  active      TINYINT(1) NOT NULL DEFAULT 1,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY ux_lf_key (tenant_id, field_key)
);

ALTER TABLE leads ADD COLUMN IF NOT EXISTS custom_values JSON NULL;
