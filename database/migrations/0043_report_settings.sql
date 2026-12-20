-- 0043: what a company sets for its reports and alarms: the price of a call minute, and the limits that raise an alarm (0 is off).

CREATE TABLE IF NOT EXISTS report_settings (
  tenant_id        CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  rate_paise       INT NOT NULL DEFAULT 0,
  acw_minutes      INT NOT NULL DEFAULT 10,
  chats_waiting    INT NOT NULL DEFAULT 0,
  answer_rate_min  INT NOT NULL DEFAULT 0,
  available_min    INT NOT NULL DEFAULT 0,
  updated_by       CHAR(36) CHARACTER SET ascii NULL,
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_report_settings_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id)
);
