-- This service needs only short-lived room state. No user or library tables.
CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY NOT NULL,
  track INTEGER NOT NULL,
  position REAL NOT NULL,
  playing INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  videoId TEXT,
  queue TEXT,
  host TEXT,
  social TEXT,
  controls INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0
);
