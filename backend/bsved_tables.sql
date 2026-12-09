-- Only needed if the web user can't CREATE TABLE (bsved_api.php creates these itself otherwise).
CREATE TABLE IF NOT EXISTS bsved_credentials (
  customer_id INT NOT NULL PRIMARY KEY, password_hash VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL, last_login DATETIME NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS bsved_sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY, customer_id INT NOT NULL,
  created_at DATETIME NOT NULL, expires_at DATETIME NOT NULL, INDEX (customer_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS bsved_attempts (
  id BIGINT AUTO_INCREMENT PRIMARY KEY, akey CHAR(64) NOT NULL, at INT NOT NULL, INDEX (akey, at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The web app's DB user ('bluesky_app') only has rights on tables it was granted, so grant the new ones too.
GRANT SELECT, INSERT, UPDATE, DELETE ON bluesky.bsved_credentials TO 'bluesky_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON bluesky.bsved_sessions    TO 'bluesky_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON bluesky.bsved_attempts    TO 'bluesky_app'@'localhost';
