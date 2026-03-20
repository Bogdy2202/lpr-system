-- init-db/01-init.sql
-- ===============================================
-- LPR System – PostgreSQL Schema + Date de test
-- ===============================================

-- 1. Users (cu email + roluri)
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,           -- bcrypt hash
  role VARCHAR(20) DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- 2. Camere
CREATE TABLE IF NOT EXISTS cameras (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  webrtc_url VARCHAR(255),                  -- ex: http://192.168.1.100
  ip INET,                                   -- tip IP valid PostgreSQL
  location VARCHAR(100),
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- 3. Permisiuni camere per utilizator
CREATE TABLE IF NOT EXISTS camera_permissions (
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  camera_id INT REFERENCES cameras(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, camera_id)
);

-- 4. Istoric detecții plăcuțe (opțional, dar foarte util)
CREATE TABLE IF NOT EXISTS plate_detections (
  id BIGSERIAL PRIMARY KEY,
  camera_id INT REFERENCES cameras(id),
  plate_text VARCHAR(20) NOT NULL,
  confidence DECIMAL(5,4),
  image_path VARCHAR(500),                   -- cale la imagine salvată (opțional)
  detected_at TIMESTAMP DEFAULT NOW()
);

-- Indexuri pentru performanță
CREATE INDEX IF NOT EXISTS idx_camera_detected ON plate_detections(camera_id, detected_at);
CREATE INDEX IF NOT EXISTS idx_plate ON plate_detections(plate_text);

-- ===============================================
-- DATE DE TEST (parola tuturor: admin123)
-- ===============================================
DO $$
BEGIN
  -- Admin
  INSERT INTO users (username, email, password, role)
  VALUES (
    'admin',
    'admin@lpr.local',
    '$2b$10$ZlMuMT8YrBXbcyzZWXbiMOsgh/2gHXy3PIw65B3rDqwU6xfbqjCuO', -- admin123
    'admin'
  )
  ON CONFLICT (username) DO UPDATE SET
    email = EXCLUDED.email,
    password = EXCLUDED.password;

  -- User normal
  INSERT INTO users (username, email, password, role)
  VALUES (
    'user1',
    'user1@lpr.local',
    '$2b$10$ZlMuMT8YrBXbcyzZWXbiMOsgh/2gHXy3PIw65B3rDqwU6xfbqjCuO', -- admin123
    'user'
  )
  ON CONFLICT (username) DO UPDATE SET
    email = EXCLUDED.email,
    password = EXCLUDED.password;

  -- Camere de test
  INSERT INTO cameras (name, webrtc_url, ip, location)
  VALUES
    ('Intrare Principală', 'http://192.168.1.100', '192.168.1.100', 'Poarta 1'),
    ('Parcare Sud',        'http://192.168.1.101', '192.168.1.101', 'Zona mare'),
    ('Ieșire Service',      'http://192.168.1.102', '192.168.1.102', 'Lateral')
  ON CONFLICT DO NOTHING;

  -- Permisiuni
  -- admin vede toate camerele
  INSERT INTO camera_permissions (user_id, camera_id)
  SELECT u.id, c.id
  FROM users u, cameras c
  WHERE u.username = 'admin'
  ON CONFLICT DO NOTHING;

  -- user1 vede doar primele 2 camere
  INSERT INTO camera_permissions (user_id, camera_id)
  VALUES (2, 1), (2, 2)
  ON CONFLICT DO NOTHING;
END $$;