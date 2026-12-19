-- 0032: chat bot and flow editor, chat file transfer, passing a late chat back to the queue, more website context in a chat,
-- customer rating of a call (C-SAT), saved lead selections, and saved reports. Everything is off or empty until someone uses it.

ALTER TABLE chat_settings
  ADD COLUMN escalate_seconds INT NOT NULL DEFAULT 0,
  ADD COLUMN bot_enabled TINYINT(1) NOT NULL DEFAULT 0;

ALTER TABLE chat_sessions
  ADD COLUMN page_title VARCHAR(200) NULL,
  ADD COLUMN referrer VARCHAR(300) NULL,
  ADD COLUMN visitor_language VARCHAR(20) NULL,
  ADD COLUMN site_context VARCHAR(1000) NULL,
  ADD COLUMN escalated_at DATETIME(3) NULL,
  ADD COLUMN bot_node CHAR(36) CHARACTER SET ascii NULL;

ALTER TABLE chat_messages ADD COLUMN file_id CHAR(36) CHARACTER SET ascii NULL;

-- the bot's menu: a tree. A visitor picks an option and the bot shows its reply and the options below it. An option can pass the chat to an agent.
CREATE TABLE IF NOT EXISTS chat_bot_nodes (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  parent_id  CHAR(36) CHARACTER SET ascii NULL,
  label      VARCHAR(80) NOT NULL,
  reply      VARCHAR(1000) NOT NULL,
  handoff    TINYINT(1) NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 100,
  KEY ix_cbn_tenant (tenant_id, parent_id, sort_order),
  CONSTRAINT fk_cbn_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chat_files (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  session_id CHAR(36) CHARACTER SET ascii NOT NULL,
  sender     VARCHAR(8) CHARACTER SET ascii NOT NULL,
  name       VARCHAR(200) NOT NULL,
  size       INT NOT NULL,
  data       MEDIUMBLOB NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_cf_session (tenant_id, session_id),
  CONSTRAINT fk_cf_session FOREIGN KEY (tenant_id, session_id) REFERENCES chat_sessions (tenant_id, id) ON DELETE CASCADE
);

-- the customer's own rating of a call (1 to 5), written down by the agent or a supervisor
CREATE TABLE IF NOT EXISTS call_csat (
  tenant_id   CHAR(36) CHARACTER SET ascii NOT NULL,
  call_id     CHAR(36) CHARACTER SET ascii NOT NULL,
  score       TINYINT NOT NULL,
  comment     VARCHAR(300) NULL,
  recorded_by CHAR(36) CHARACTER SET ascii NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, call_id),
  KEY ix_csat_time (tenant_id, created_at),
  CONSTRAINT fk_csat_call FOREIGN KEY (tenant_id, call_id) REFERENCES call_sessions (tenant_id, id) ON DELETE CASCADE
);

-- a named set of filters on the Leads page, private to one person or shared with the company
CREATE TABLE IF NOT EXISTS saved_views (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  page       VARCHAR(16) CHARACTER SET ascii NOT NULL,
  name       VARCHAR(80) NOT NULL,
  filters    VARCHAR(2000) NOT NULL,
  shared     TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_sv_tenant (tenant_id, page, shared),
  CONSTRAINT fk_sv_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

-- a report someone designed: which figures, which period, which grouping
CREATE TABLE IF NOT EXISTS saved_reports (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  created_by CHAR(36) CHARACTER SET ascii NOT NULL,
  name       VARCHAR(80) NOT NULL,
  design     VARCHAR(2000) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_sr_tenant (tenant_id),
  CONSTRAINT fk_sr_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);
