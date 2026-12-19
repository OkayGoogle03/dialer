-- Several numbers for one lead. The number on the lead stays the main one; these are tried after it, in the order kept here.
CREATE TABLE IF NOT EXISTS lead_numbers (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  lead_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  phone      VARCHAR(20) CHARACTER SET ascii NOT NULL,
  label      VARCHAR(40) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  -- a number belongs to one lead in a company
  UNIQUE KEY uq_lead_numbers_phone (tenant_id, phone),
  KEY ix_lead_numbers_lead (tenant_id, lead_id, sort_order),
  CONSTRAINT fk_lead_numbers_lead FOREIGN KEY (tenant_id, lead_id) REFERENCES leads (tenant_id, id) ON DELETE CASCADE
);
