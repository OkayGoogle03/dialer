-- 0044: co-browsing. While a visitor agrees, the last copy of the page they are on is kept here for their agent to look at; it is wiped when either side stops.

CREATE TABLE IF NOT EXISTS chat_cobrowse (
  session_id CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  status     VARCHAR(5) CHARACTER SET ascii NOT NULL,
  page       MEDIUMTEXT NULL,
  url        VARCHAR(300) NULL,
  width      INT NOT NULL DEFAULT 0,
  height     INT NOT NULL DEFAULT 0,
  scroll_x   INT NOT NULL DEFAULT 0,
  scroll_y   INT NOT NULL DEFAULT 0,
  version    INT NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_cobrowse_session FOREIGN KEY (tenant_id, session_id) REFERENCES chat_sessions (tenant_id, id) ON DELETE CASCADE
);
