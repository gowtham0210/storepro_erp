-- FP-02: recovery keys, so an administrator who forgot their password can get back in.
--
-- StorePro runs on one computer, often offline, with no email address on a user, so the way back
-- in is a long random key made once and kept on paper. Only a hash of the key is stored here
-- (never the key). One row per administrator; making a new key replaces the old row, and a
-- successful reset deletes it. The key is used once.

CREATE TABLE recovery_keys (
  user_id    INTEGER PRIMARY KEY REFERENCES users (user_id),
  key_hash   TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
