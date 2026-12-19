-- Small per-person settings that follow the person across devices: which dashboard cards they see and in what order, and their language.
CREATE TABLE IF NOT EXISTS user_preferences (
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  pref_key   VARCHAR(20) CHARACTER SET ascii NOT NULL,
  pref_value VARCHAR(2000) NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, user_id, pref_key)
);
