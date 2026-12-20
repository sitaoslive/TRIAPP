import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ValidationError } from "../../errors/app-error.js";

/**
 * C-015 server-side FCM device-token registration. The raw token is never
 * stored or returned: only its SHA-256 hash + last 4 chars, so a DB leak
 * does not hand out push capability. Consequence, stated honestly: sending
 * push is NOT commissioned by this registry alone — a sender needs the raw
 * token, which requires an encrypted-at-rest store + owner Firebase config
 * (google-services.json / FCM service account). Until then status is
 * `registered_hash_only` and no push is claimed or faked. Rotation is
 * register-new + revoke-old; logout revokes all of the user's tokens.
 */
export interface PushTokenRecord {
  id: string;
  userId: string;
  platform: "android";
  tokenHash: string;
  tokenLast4: string;
  status: "registered_hash_only" | "revoked";
  createdAt: string;
  lastSeenAt: string;
}

interface Row extends Record<string, unknown> {
  id: string; user_id: string; platform: string; token_hash: string;
  token_last4: string; status: string; created_at: string; last_seen_at: string;
}

function toRecord(r: Row): PushTokenRecord {
  return {
    id: r.id, userId: r.user_id, platform: "android",
    tokenHash: r.token_hash, tokenLast4: r.token_last4,
    status: r.status === "revoked" ? "revoked" : "registered_hash_only",
    createdAt: r.created_at, lastSeenAt: r.last_seen_at,
  };
}

export function hashPushToken(token: string): string {
  return createHash("sha256").update(token.trim()).digest("hex");
}

export class PushTokenService {
  public constructor(private readonly db: DatabaseClient) {}

  public async register(params: {
    userId: string; platform: string; token: string; now?: Date;
  }): Promise<PushTokenRecord> {
    if (params.platform !== "android") {
      throw new ValidationError("platform must be android (only commissioned client)");
    }
    const token = params.token.trim();
    // FCM registration tokens are long opaque strings; reject obvious junk
    // and anything that looks like a credential of another kind.
    if (token.length < 32 || token.length > 4096 || /\s/.test(token)) {
      throw new ValidationError("push token must be a 32..4096 char opaque token without whitespace");
    }
    const nowIso = (params.now ?? new Date()).toISOString();
    const hash = hashPushToken(token);
    const existing = await this.db.query<Row>(
      `SELECT id, user_id, platform, token_hash, token_last4, status, created_at, last_seen_at FROM device_push_tokens WHERE user_id = $1 AND token_hash = $2`,
      [params.userId, hash],
    );
    const row = existing.rows[0];
    if (row) {
      await this.db.query(
        `UPDATE device_push_tokens SET status = 'registered_hash_only', last_seen_at = $1 WHERE id = $2`,
        [nowIso, row.id],
      );
      return { ...toRecord(row), status: "registered_hash_only", lastSeenAt: nowIso };
    }
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO device_push_tokens
        (id, user_id, platform, token_hash, token_last4, status, created_at, last_seen_at)
       VALUES ($1, $2, 'android', $3, $4, 'registered_hash_only', $5, $5)`,
      [id, params.userId, hash, token.slice(-4), nowIso],
    );
    return {
      id, userId: params.userId, platform: "android", tokenHash: hash,
      tokenLast4: token.slice(-4), status: "registered_hash_only",
      createdAt: nowIso, lastSeenAt: nowIso,
    };
  }

  public async listForUser(userId: string): Promise<PushTokenRecord[]> {
    const res = await this.db.query<Row>(
      `SELECT id, user_id, platform, token_hash, token_last4, status, created_at, last_seen_at FROM device_push_tokens WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [userId],
    );
    return res.rows.map(toRecord);
  }

  /** Revoke one token (by raw token or record id); returns rows affected. */
  public async revoke(params: { userId: string; token?: string; id?: string }): Promise<number> {
    if (params.token) {
      const res = await this.db.query(
        `UPDATE device_push_tokens SET status = 'revoked'
         WHERE user_id = $1 AND token_hash = $2 AND status != 'revoked'`,
        [params.userId, hashPushToken(params.token)],
      );
      return res.rowCount ?? 0;
    }
    if (params.id) {
      const res = await this.db.query(
        `UPDATE device_push_tokens SET status = 'revoked'
         WHERE user_id = $1 AND id = $2 AND status != 'revoked'`,
        [params.userId, params.id],
      );
      return res.rowCount ?? 0;
    }
    throw new ValidationError("token or id is required to revoke a push token");
  }

  /** Logout: no device keeps receiving owner pushes after sign-out. */
  public async revokeAllForUser(userId: string): Promise<number> {
    const res = await this.db.query(
      `UPDATE device_push_tokens SET status = 'revoked'
       WHERE user_id = $1 AND status != 'revoked'`,
      [userId],
    );
    return res.rowCount ?? 0;
  }
}
