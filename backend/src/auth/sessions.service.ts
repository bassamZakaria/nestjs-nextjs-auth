import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type ClientSession, type Model } from 'mongoose';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { AppConfigService } from '../config/env.validation.js';
import {
  Session,
  USER_AGENT_MAX_LENGTH,
  type SessionDocument,
} from './session.schema.js';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// How long the previous refresh secret still works after a rotation, for a client whose refresh response was lost.
export const REFRESH_GRACE_MS = 30 * 1000;

const SESSION_ID_PATTERN = /^[0-9a-f]{24}$/;
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

type ParsedRefreshToken = {
  sessionId: string;
  family: string;
  secret: string;
  familyHash: string;
  tokenHash: string;
};

export type IssuedSession = { session: SessionDocument; refreshToken: string };

export type SessionContext = { userAgent?: string; ip?: string };

const newSecret = () => randomBytes(32).toString('base64url');

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

const parseRefreshToken = (token: string): ParsedRefreshToken | null => {
  const parts = token.split('.');
  const [sessionId, family, secret] = parts;
  if (
    parts.length !== 3 ||
    !SESSION_ID_PATTERN.test(sessionId) ||
    !SECRET_PATTERN.test(family) ||
    !SECRET_PATTERN.test(secret)
  ) {
    return null;
  }
  return {
    sessionId,
    family,
    secret,
    familyHash: sha256(family),
    tokenHash: sha256(secret),
  };
};

@Injectable()
export class SessionsService implements OnModuleInit {
  private readonly logger = new Logger(SessionsService.name);

  // Domain-separated from the JWT signing use of the same secret.
  private readonly rotationKey: Buffer;

  constructor(
    @InjectModel(Session.name) private readonly sessions: Model<Session>,
    config: AppConfigService,
  ) {
    this.rotationKey = createHmac(
      'sha256',
      config.get('JWT_ACCESS_SECRET', { infer: true }),
    )
      .update('refresh-token-rotation')
      .digest();
  }

  // The next secret is derived from the current one, so a retry of the same refresh gets the same token back.
  private nextSecret(secret: string) {
    return createHmac('sha256', this.rotationKey)
      .update(secret)
      .digest('base64url');
  }

  async onModuleInit() {
    await this.sessions.init();
  }

  async create(
    userId: Types.ObjectId,
    { userAgent, ip }: SessionContext = {},
    transaction?: ClientSession,
  ): Promise<IssuedSession> {
    const family = newSecret();
    const secret = newSecret();
    const now = new Date();
    const [session] = await this.sessions.create(
      [
        {
          userId,
          familyHash: sha256(family),
          tokenHash: sha256(secret),
          lastUsedAt: now,
          userAgent: userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null,
          ip: ip ?? null,
          expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
        },
      ],
      { session: transaction },
    );
    return { session, refreshToken: `${session.id}.${family}.${secret}` };
  }

  async rotate(refreshToken: string): Promise<IssuedSession | null> {
    const parsed = parseRefreshToken(refreshToken);
    if (!parsed) {
      return null;
    }
    const { sessionId, family, secret, familyHash, tokenHash } = parsed;
    const next = this.nextSecret(secret);
    const now = new Date();
    const live = { _id: sessionId, familyHash, expiresAt: { $gt: now } };
    const session =
      (await this.sessions.findOneAndUpdate(
        { ...live, tokenHash },
        {
          $set: {
            tokenHash: sha256(next),
            previousHash: tokenHash,
            rotatedAt: now,
            lastUsedAt: now,
          },
        },
        { returnDocument: 'after' },
      )) ??
      // Grace: the secret just replaced, presented again within seconds, is a lost response or a concurrent
      // request, not a replay. Nothing is written: the same next secret is derived and returned again.
      (await this.sessions.findOne({
        ...live,
        previousHash: tokenHash,
        tokenHash: sha256(next),
        rotatedAt: { $gt: new Date(now.getTime() - REFRESH_GRACE_MS) },
      }));
    if (session) {
      return { session, refreshToken: `${session.id}.${family}.${next}` };
    }
    // Only a stale secret of the real family is theft: a guessed id must not revoke, an expired current secret is not a replay.
    const { deletedCount } = await this.sessions.deleteOne({
      _id: sessionId,
      familyHash,
      tokenHash: { $ne: tokenHash },
    });
    if (deletedCount > 0) {
      this.logger.warn(
        { sessionId },
        'Refresh token reuse detected, session revoked (possible token theft)',
      );
    }
    return null;
  }

  async revoke(refreshToken: string): Promise<void> {
    const parsed = parseRefreshToken(refreshToken);
    if (!parsed) {
      return;
    }
    const { sessionId, familyHash } = parsed;
    const { deletedCount } = await this.sessions.deleteOne({
      _id: sessionId,
      familyHash,
    });
    if (deletedCount > 0) {
      this.logger.log({ sessionId }, 'User logged out');
    }
  }

  // Uses the userId index; MongoDB has no cascade, so account deletion calls this itself.
  async revokeAllForUser(
    userId: Types.ObjectId,
    transaction?: ClientSession,
  ): Promise<number> {
    const { deletedCount } = await this.sessions.deleteMany(
      { userId },
      { session: transaction },
    );
    return deletedCount;
  }
}
