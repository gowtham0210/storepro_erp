import { createHash } from 'node:crypto'

/**
 * A shop's place in a staged rollout: a number from 0 to 99 that never changes for this install.
 * A release offered to 10% of shops reaches the shops with a bucket under 10. Only the bucket is
 * sent to the server, never the install id, so it says nothing about who the shop is.
 */
export function rolloutBucket(installId: string): number {
  const digest = createHash('sha256').update(`storepro-rollout:${installId}`).digest()
  return digest.readUInt32BE(0) % 100
}
