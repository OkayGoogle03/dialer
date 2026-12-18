-- 0027: a message a supervisor sends to every agent, shown on their screen until it expires.
CREATE TABLE IF NOT EXISTS broadcasts (
  id         CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  tenant_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  message    VARCHAR(300) NOT NULL,
  created_by CHAR(36) CHARACTER SET ascii NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3) NOT NULL,
  KEY ix_bc_tenant (tenant_id, expires_at),
  CONSTRAINT fk_bc_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
);
