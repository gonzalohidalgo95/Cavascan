-- =============================================================================
-- CavaScan ERP — Esquema SQL de Trazabilidad de Dispositivos y Auditoría
-- Compatible con PostgreSQL 15+ (principal) y MySQL 8.0+ (equivalente incluido)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) POSTGRESQL 15+ DDL
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS devices (
  id                VARCHAR(128) PRIMARY KEY, -- formato recomendado: "<owner_id>_<device_uuid>"
  owner_id          VARCHAR(128) NOT NULL,    -- tenant / comercio propietario
  device_uuid       VARCHAR(128) NOT NULL,    -- UUID persistido en LocalStorage/Cookie
  custom_name       VARCHAR(120) NOT NULL,    -- ej: "Caja Principal", "PC Depósito"
  is_custom_named   BOOLEAN      NOT NULL DEFAULT FALSE,
  status            VARCHAR(16)  NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active', 'revoked')),
  user_agent        VARCHAR(400) NOT NULL DEFAULT '',
  os_name           VARCHAR(64)  NOT NULL DEFAULT '',
  browser_name      VARCHAR(64)  NOT NULL DEFAULT '',
  last_ip           VARCHAR(64)  NOT NULL DEFAULT '',
  last_actor_uid    VARCHAR(128) NOT NULL DEFAULT '',
  last_actor_email  VARCHAR(200) NOT NULL DEFAULT '',
  last_seen_at_utc  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  revoked_at_utc    TIMESTAMPTZ  NULL,
  revoked_by_uid    VARCHAR(128) NULL,
  notes             VARCHAR(300) NULL,
  created_at_utc    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at_utc    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_devices_owner_uuid UNIQUE (owner_id, device_uuid)
);

CREATE INDEX IF NOT EXISTS idx_devices_owner_status
  ON devices (owner_id, status, last_seen_at_utc DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id                VARCHAR(128) PRIMARY KEY,
  owner_id          VARCHAR(128) NOT NULL,
  timestamp_utc     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  local_timestamp   VARCHAR(48)  NOT NULL,
  timezone          VARCHAR(64)  NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  user_id           VARCHAR(128) NOT NULL,
  actor_email       VARCHAR(200) NOT NULL,
  actor_name        VARCHAR(120) NOT NULL DEFAULT '',
  actor_role        VARCHAR(20)  NOT NULL
                    CHECK (actor_role IN ('owner', 'employee', 'superadmin')),
  device_id         VARCHAR(128) NULL REFERENCES devices(id) ON DELETE SET NULL,
  device_name       VARCHAR(120) NOT NULL DEFAULT '',
  ip_address        VARCHAR(64)  NOT NULL DEFAULT '',
  user_agent        VARCHAR(300) NOT NULL DEFAULT '',
  module            VARCHAR(32)  NOT NULL
                    CHECK (module IN (
                      'ventas', 'compras', 'pagos', 'inventario',
                      'clientes', 'empleados', 'dispositivos', 'arca', 'sistema'
                    )),
  record_id         VARCHAR(128) NOT NULL,
  action            VARCHAR(16)  NOT NULL
                    CHECK (action IN ('CREATE', 'UPDATE', 'DELETE')),
  action_code       VARCHAR(60)  NOT NULL,
  readable_phrase   VARCHAR(500) NOT NULL,
  old_values        JSONB        NULL, -- NULL cuando action = 'CREATE'
  new_values        JSONB        NULL  -- NULL cuando action = 'DELETE'
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_owner_ts
  ON audit_logs (owner_id, timestamp_utc DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_module_record
  ON audit_logs (owner_id, module, record_id, timestamp_utc DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_device
  ON audit_logs (owner_id, device_id, timestamp_utc DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user
  ON audit_logs (owner_id, user_id, timestamp_utc DESC);

-- -----------------------------------------------------------------------------
-- 2) MYSQL 8.0+ DDL EQUIVALENTE (si se despliega sobre MySQL / MariaDB)
-- -----------------------------------------------------------------------------
/*
CREATE TABLE IF NOT EXISTS devices (
  id                VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id          VARCHAR(128) NOT NULL,
  device_uuid       VARCHAR(128) NOT NULL,
  custom_name       VARCHAR(120) NOT NULL,
  is_custom_named   TINYINT(1)   NOT NULL DEFAULT 0,
  status            ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
  user_agent        VARCHAR(400) NOT NULL DEFAULT '',
  os_name           VARCHAR(64)  NOT NULL DEFAULT '',
  browser_name      VARCHAR(64)  NOT NULL DEFAULT '',
  last_ip           VARCHAR(64)  NOT NULL DEFAULT '',
  last_actor_uid    VARCHAR(128) NOT NULL DEFAULT '',
  last_actor_email  VARCHAR(200) NOT NULL DEFAULT '',
  last_seen_at_utc  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  revoked_at_utc    DATETIME(3)  NULL,
  revoked_by_uid    VARCHAR(128) NULL,
  notes             VARCHAR(300) NULL,
  created_at_utc    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at_utc    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_devices_owner_uuid (owner_id, device_uuid),
  KEY idx_devices_owner_status (owner_id, status, last_seen_at_utc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id                VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id          VARCHAR(128) NOT NULL,
  timestamp_utc     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  local_timestamp   VARCHAR(48)  NOT NULL,
  timezone          VARCHAR(64)  NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  user_id           VARCHAR(128) NOT NULL,
  actor_email       VARCHAR(200) NOT NULL,
  actor_name        VARCHAR(120) NOT NULL DEFAULT '',
  actor_role        ENUM('owner', 'employee', 'superadmin') NOT NULL,
  device_id         VARCHAR(128) NULL,
  device_name       VARCHAR(120) NOT NULL DEFAULT '',
  ip_address        VARCHAR(64)  NOT NULL DEFAULT '',
  user_agent        VARCHAR(300) NOT NULL DEFAULT '',
  module            ENUM(
                      'ventas', 'compras', 'pagos', 'inventario',
                      'clientes', 'empleados', 'dispositivos', 'arca', 'sistema'
                    ) NOT NULL,
  record_id         VARCHAR(128) NOT NULL,
  action            ENUM('CREATE', 'UPDATE', 'DELETE') NOT NULL,
  action_code       VARCHAR(60)  NOT NULL,
  readable_phrase   VARCHAR(500) NOT NULL,
  old_values        JSON         NULL,
  new_values        JSON         NULL,
  CONSTRAINT fk_audit_logs_device
    FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL,
  KEY idx_audit_logs_owner_ts (owner_id, timestamp_utc),
  KEY idx_audit_logs_module_record (owner_id, module, record_id, timestamp_utc),
  KEY idx_audit_logs_device (owner_id, device_id, timestamp_utc),
  KEY idx_audit_logs_user (owner_id, user_id, timestamp_utc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
*/
