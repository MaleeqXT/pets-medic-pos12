CREATE DATABASE IF NOT EXISTS pets_medic_pos CHARACTER SET utf8mb4;

CREATE TABLE IF NOT EXISTS pets_medic_pos.branches (
  id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(80) NOT NULL,
  code VARCHAR(8) CHARACTER SET ascii NOT NULL,
  business VARCHAR(24) CHARACTER SET ascii NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY branches_code (code),
  KEY branches_business (business),
  CHECK (business IN ('pets_medic', 'khosa_traders'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
