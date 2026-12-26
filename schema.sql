CREATE TABLE IF NOT EXISTS host_settings (
  id SERIAL PRIMARY KEY,
  chat_enabled BOOLEAN DEFAULT TRUE,
  maintenance_mode BOOLEAN DEFAULT FALSE,
  show_community BOOLEAN DEFAULT TRUE,
  community_url TEXT DEFAULT 'https://example.com',
  allow_slang BOOLEAN DEFAULT FALSE,
  allow_links BOOLEAN DEFAULT FALSE,
  allow_phones BOOLEAN DEFAULT FALSE,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chat_archives (
  id SERIAL PRIMARY KEY,
  summary TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id SERIAL PRIMARY KEY,
  archive_id INTEGER REFERENCES chat_archives(id) ON DELETE CASCADE,
  sender_nick TEXT,
  message_text TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS moderation_logs (
  id SERIAL PRIMARY KEY,
  rule TEXT,
  detail TEXT,
  socket_id TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO host_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING; 