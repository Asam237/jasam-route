-- Dates : millisecondes depuis 1970, posées par le serveur sauf mention contraire.
CREATE TABLE users (
  uid TEXT PRIMARY KEY,
  telegram_id TEXT UNIQUE,            -- NULL : conducteur anonyme
  telegram_name TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  nom TEXT, telephone TEXT, plaque TEXT, ville TEXT, ville_confirmee TEXT,
  consent_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER
);

-- Seule l'empreinte du jeton est gardée. Une session fermée reste marquée : son jeton ne doit pas resservir.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX sessions_uid ON sessions(uid);

CREATE TABLE login_codes (
  code_hash TEXT PRIMARY KEY,
  telegram_id TEXT NOT NULL UNIQUE,
  telegram_name TEXT,
  expires_at INTEGER NOT NULL
);

CREATE TABLE lawyers (
  uid TEXT PRIMARY KEY,
  nom TEXT NOT NULL, telephone TEXT NOT NULL, ville TEXT NOT NULL, barreau TEXT NOT NULL,
  verifie INTEGER NOT NULL DEFAULT 0,
  disponible INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  verified_at INTEGER
);

CREATE TABLE sos (
  id TEXT PRIMARY KEY,
  driver_id TEXT NOT NULL,            -- '' : compte du conducteur supprimé
  driver_nom TEXT NOT NULL DEFAULT '', driver_telephone TEXT NOT NULL DEFAULT '', plaque TEXT NOT NULL DEFAULT '',
  ville TEXT NOT NULL DEFAULT '',     -- '' : tout le Cameroun
  authority TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'taken', 'closed')),
  lawyer_id TEXT, lawyer_nom TEXT, lawyer_telephone TEXT,
  lat REAL, lng REAL, accuracy REAL,
  created_at INTEGER NOT NULL,
  client_created_at INTEGER,          -- horloge du téléphone
  alert_scope TEXT, alert_started_at INTEGER, notified_at INTEGER, notified_count INTEGER,
  taken_at INTEGER, opened_at INTEGER, closed_at INTEGER, live_ended_at INTEGER,
  last_driver_release_at INTEGER,
  unanswered_alerted_at INTEGER
);
CREATE INDEX sos_driver ON sos(driver_id, created_at);
CREATE INDEX sos_lawyer ON sos(lawyer_id, created_at);
CREATE INDEX sos_status ON sos(status, created_at);
CREATE INDEX sos_created ON sos(created_at);

-- Avocats écartés d'un SOS : ni repris par eux, ni alertés de nouveau (D2).
CREATE TABLE sos_excluded (sos_id TEXT NOT NULL, lawyer_id TEXT NOT NULL, PRIMARY KEY (sos_id, lawyer_id)) WITHOUT ROWID;

-- Preuve : ajout seulement. Les déclencheurs refusent toute modification, même par une erreur du serveur.
CREATE TABLE chunks (
  sos_id TEXT NOT NULL, seq INTEGER NOT NULL,
  sha256 TEXT NOT NULL, prev_sha256 TEXT,
  recorded_at INTEGER NOT NULL,       -- horloge du téléphone
  uploaded_at INTEGER NOT NULL,
  size INTEGER NOT NULL, mime TEXT NOT NULL, path TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  interrupted_after TEXT,
  PRIMARY KEY (sos_id, seq)
);
CREATE TRIGGER chunks_no_update BEFORE UPDATE ON chunks BEGIN SELECT RAISE(ABORT, 'chunks are append-only'); END;
CREATE TRIGGER chunks_no_delete BEFORE DELETE ON chunks BEGIN SELECT RAISE(ABORT, 'chunks are append-only'); END;

-- Utilisée seulement si aucun espace R2 n'est relié.
CREATE TABLE audio_blobs (path TEXT PRIMARY KEY, data BLOB NOT NULL);

CREATE TABLE notes (
  sos_id TEXT NOT NULL, lawyer_id TEXT NOT NULL,
  text TEXT NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (sos_id, lawyer_id)
);

CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,                 -- take, release, close_false, verify, retire
  sos_id TEXT, actor TEXT, actor_uid TEXT, lawyer_id TEXT,
  at INTEGER NOT NULL
);

CREATE TABLE infractions (slug TEXT PRIMARY KEY, libelle TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
