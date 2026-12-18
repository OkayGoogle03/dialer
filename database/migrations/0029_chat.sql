-- 0029: web chat. A visitor on a company's website chats with the company's agents through the dialer's own pages (no outside service).
-- Chat is off for a company until an administrator switches it on. A visitor's token is stored only as a hash.

CREATE TABLE IF NOT EXISTS chat_settings (
  tenant_id           CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  enabled             TINYINT(1) NOT NULL DEFAULT 0,
  welcome_message     VARCHAR(300) NOT NULL DEFAULT 'Hello! How can we help you?',
  offline_message     VARCHAR(300) NOT NULL DEFAULT 'We are not online right now. Leave your message and we will reply here as soon as we are back.',
  hours_start         CHAR(5) CHARACTER SET ascii NULL,
  hours_end           CHAR(5) CHARACTER SET ascii NULL,
  first_reply_seconds INT NOT NULL DEFAULT 60,
  max_chats_per_agent INT NOT NULL DEFAULT 3,
  updated_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_chs_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

-- ready-made replies an agent can insert
CREATE TABLE IF NOT EXISTS chat_canned (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  title      VARCHAR(60) NOT NULL,
  body       VARCHAR(500) NOT NULL,
  sort_order INT NOT NULL DEFAULT 100,
  KEY ix_cc_tenant (tenant_id, sort_order),
  CONSTRAINT fk_cc_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);

-- which agents are looking at the chat inbox now
CREATE TABLE IF NOT EXISTS chat_agents (
  tenant_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id      CHAR(36) CHARACTER SET ascii NOT NULL,
  last_seen_at DATETIME(3) NOT NULL,
  PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT fk_ca2_user FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id              CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id       CHAR(36) CHARACTER SET ascii NOT NULL,
  token_hash      CHAR(64) CHARACTER SET ascii NOT NULL,
  visitor_name    VARCHAR(100) NOT NULL,
  visitor_contact VARCHAR(100) NULL,
  page_url        VARCHAR(300) NULL,
  status          VARCHAR(8) CHARACTER SET ascii NOT NULL DEFAULT 'waiting',
  agent_id        CHAR(36) CHARACTER SET ascii NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  assigned_at     DATETIME(3) NULL,
  first_reply_at  DATETIME(3) NULL,
  closed_at       DATETIME(3) NULL,
  closed_by       VARCHAR(8) CHARACTER SET ascii NULL,
  rating          TINYINT NULL,
  rating_comment  VARCHAR(300) NULL,
  last_visitor_at DATETIME(3) NULL,
  last_agent_at   DATETIME(3) NULL,
  UNIQUE KEY uq_chs_tenant_id (tenant_id, id),
  KEY ix_chs_status (tenant_id, status, created_at),
  KEY ix_chs_agent (tenant_id, agent_id, status),
  KEY ix_chs_closed (tenant_id, closed_at),
  CONSTRAINT fk_chs2_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE,
  CONSTRAINT fk_chs2_agent FOREIGN KEY (tenant_id, agent_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  session_id CHAR(36) CHARACTER SET ascii NOT NULL,
  seq        INT NOT NULL,
  sender     VARCHAR(8) CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36) CHARACTER SET ascii NULL,
  body       VARCHAR(2000) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, session_id, seq),
  CONSTRAINT fk_chm_session FOREIGN KEY (tenant_id, session_id) REFERENCES chat_sessions (tenant_id, id) ON DELETE CASCADE
);
