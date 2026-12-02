-- 0015: dispositions, campaigns and leads.
-- Every table keeps the tenant id in its keys, so the database itself refuses a link across tenants.
-- Deleting is soft (deleted_at; record_status and live follow it), as in 0011.

-- the outcomes an agent can pick after a call; lead_status is the status the lead moves to
CREATE TABLE IF NOT EXISTS dispositions (
  id                CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id         CHAR(36) CHARACTER SET ascii NOT NULL,
  code              VARCHAR(40) CHARACTER SET ascii NOT NULL,
  name              VARCHAR(100) NOT NULL,
  lead_status       VARCHAR(20) CHARACTER SET ascii NOT NULL,
  requires_callback TINYINT(1) NOT NULL DEFAULT 0,
  is_system         TINYINT(1) NOT NULL DEFAULT 0,
  active            TINYINT(1) NOT NULL DEFAULT 1,
  sort_order        INT NOT NULL DEFAULT 100,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at        DATETIME(3) NULL,
  record_status     TINYINT AS (IF(deleted_at IS NULL, 1, 0)) VIRTUAL,
  live              TINYINT AS (IF(deleted_at IS NULL, 1, NULL)) VIRTUAL,
  UNIQUE KEY uq_disp_tenant_id (tenant_id, id),
  UNIQUE KEY uq_disp_tenant_code (tenant_id, code, live),
  CONSTRAINT fk_disp_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS campaigns (
  id            CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id     CHAR(36) CHARACTER SET ascii NOT NULL,
  name          VARCHAR(150) COLLATE utf8mb4_general_ci NOT NULL,
  type          VARCHAR(16) CHARACTER SET ascii NOT NULL DEFAULT 'manual',
  status        VARCHAR(16) CHARACTER SET ascii NOT NULL DEFAULT 'draft',
  description   VARCHAR(500) NULL,
  script        TEXT NULL,
  starts_at     DATETIME(3) NULL,
  ends_at       DATETIME(3) NULL,
  window_start  CHAR(5) CHARACTER SET ascii NULL,
  window_end    CHAR(5) CHARACTER SET ascii NULL,
  created_by    CHAR(36) CHARACTER SET ascii NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at    DATETIME(3) NULL,
  record_status TINYINT AS (IF(deleted_at IS NULL, 1, 0)) VIRTUAL,
  live          TINYINT AS (IF(deleted_at IS NULL, 1, NULL)) VIRTUAL,
  UNIQUE KEY uq_camp_tenant_id (tenant_id, id),
  UNIQUE KEY uq_camp_tenant_name (tenant_id, name, live),
  KEY ix_camp_status (tenant_id, status),
  CONSTRAINT fk_camp_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS campaign_agents (
  tenant_id   CHAR(36) CHARACTER SET ascii NOT NULL,
  campaign_id CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id     CHAR(36) CHARACTER SET ascii NOT NULL,
  PRIMARY KEY (campaign_id, user_id),
  KEY ix_ca_user (tenant_id, user_id),
  CONSTRAINT fk_ca_campaign FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_ca_user FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS campaign_teams (
  tenant_id   CHAR(36) CHARACTER SET ascii NOT NULL,
  campaign_id CHAR(36) CHARACTER SET ascii NOT NULL,
  team_id     CHAR(36) CHARACTER SET ascii NOT NULL,
  PRIMARY KEY (campaign_id, team_id),
  KEY ix_ct_team (tenant_id, team_id),
  CONSTRAINT fk_ct_campaign FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_ct_team FOREIGN KEY (tenant_id, team_id) REFERENCES teams (tenant_id, id)
);

-- which dispositions an agent may choose in a campaign (none listed = all of them)
CREATE TABLE IF NOT EXISTS campaign_dispositions (
  tenant_id      CHAR(36) CHARACTER SET ascii NOT NULL,
  campaign_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  disposition_id CHAR(36) CHARACTER SET ascii NOT NULL,
  PRIMARY KEY (campaign_id, disposition_id),
  CONSTRAINT fk_cd_campaign FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_cd_disposition FOREIGN KEY (tenant_id, disposition_id) REFERENCES dispositions (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS leads (
  id               CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id        CHAR(36) CHARACTER SET ascii NOT NULL,
  name             VARCHAR(200) NOT NULL,
  phone            VARCHAR(20) CHARACTER SET ascii NOT NULL,
  email            VARCHAR(254) NULL,
  company          VARCHAR(200) NULL,
  source           VARCHAR(100) NULL,
  status           VARCHAR(20) CHARACTER SET ascii NOT NULL DEFAULT 'new',
  campaign_id      CHAR(36) CHARACTER SET ascii NULL,
  assigned_user_id CHAR(36) CHARACTER SET ascii NULL,
  remarks          VARCHAR(1000) NULL,
  next_follow_up_at DATETIME(3) NULL,
  archived_at      DATETIME(3) NULL,
  created_by       CHAR(36) CHARACTER SET ascii NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at       DATETIME(3) NULL,
  record_status    TINYINT AS (IF(deleted_at IS NULL, 1, 0)) VIRTUAL,
  live             TINYINT AS (IF(deleted_at IS NULL, 1, NULL)) VIRTUAL,
  UNIQUE KEY uq_leads_tenant_id (tenant_id, id),
  -- one live lead per phone number in a tenant: this is the duplicate check
  UNIQUE KEY uq_leads_tenant_phone (tenant_id, phone, live),
  KEY ix_leads_status (tenant_id, status, created_at),
  KEY ix_leads_campaign (tenant_id, campaign_id),
  KEY ix_leads_user (tenant_id, assigned_user_id),
  CONSTRAINT fk_leads_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE,
  CONSTRAINT fk_leads_campaign FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns (tenant_id, id),
  CONSTRAINT fk_leads_user FOREIGN KEY (tenant_id, assigned_user_id) REFERENCES users (tenant_id, id)
);

-- everything that happens to a lead, newest last
CREATE TABLE IF NOT EXISTS lead_history (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  lead_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  kind       VARCHAR(20) CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36) CHARACTER SET ascii NULL,
  summary    VARCHAR(500) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_lh_lead (tenant_id, lead_id, created_at),
  CONSTRAINT fk_lh_lead FOREIGN KEY (tenant_id, lead_id) REFERENCES leads (tenant_id, id) ON DELETE CASCADE
);
