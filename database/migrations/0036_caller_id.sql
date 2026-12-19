-- Which number customers see when an agent calls. 'sticky': the same customer is always shown the same number. 'rotate': the numbers take turns.
CREATE TABLE IF NOT EXISTS caller_id_settings (
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  mode       VARCHAR(8) CHARACTER SET ascii NOT NULL DEFAULT 'off',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
);

CREATE TABLE IF NOT EXISTS caller_id_numbers (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  phone      VARCHAR(20) CHARACTER SET ascii NOT NULL,
  label      VARCHAR(40) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_cid_phone (tenant_id, phone)
);
