import { Repository } from '../db/repository'

export interface RecoveryKeyRecord {
  userId: number
  keyHash: string
  createdAt: number
}

/** The recovery_keys table: one hash per administrator. The key itself is never stored. */
export class RecoveryKeyRepository extends Repository {
  find(userId: number): RecoveryKeyRecord | null {
    const row = this.db.get<{ user_id: number; key_hash: string; created_at: number }>(
      'SELECT user_id, key_hash, created_at FROM recovery_keys WHERE user_id = ?',
      [userId]
    )
    return row ? { userId: row.user_id, keyHash: row.key_hash, createdAt: row.created_at } : null
  }

  /** Saves the hash of a new key, replacing the administrator's old one. */
  replace(userId: number, keyHash: string): void {
    this.db.run(
      `INSERT INTO recovery_keys (user_id, key_hash, created_at) VALUES (?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET key_hash = excluded.key_hash, created_at = excluded.created_at`,
      [userId, keyHash, this.now()]
    )
  }

  remove(userId: number): void {
    this.db.run('DELETE FROM recovery_keys WHERE user_id = ?', [userId])
  }
}
