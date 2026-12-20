-- 0042: agents' planned shifts, for workforce planning. Times are stored in UTC like every other time.

CREATE TABLE IF NOT EXISTS shifts (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36) CHARACTER SET ascii NOT NULL,
  start_at   DATETIME(3) NOT NULL,
  end_at     DATETIME(3) NOT NULL,
  created_by CHAR(36) CHARACTER SET ascii NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_shifts_user_start (tenant_id, user_id, start_at),
  KEY ix_shifts_time (tenant_id, start_at),
  CONSTRAINT fk_shifts_user FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
