import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import type { AccessTokenPayload } from '../common/current-user-id.decorator.js';
import type { UserDocument } from '../users/user.schema.js';
import { UsersService } from '../users/users.service.js';
import type { IssuedTokens } from './auth-cookies.js';
import type { SignInDto } from './dto/sign-in.dto.js';
import type { SignUpDto } from './dto/sign-up.dto.js';
import { PasswordHasher } from './password-hasher.service.js';
import {
  SessionsService,
  type IssuedSession,
  type SessionContext,
} from './sessions.service.js';

export enum AuthErrorMessage {
  InvalidCredentials = 'Invalid email or password',
}

export type AuthResult = { user: UserDocument; tokens: IssuedTokens };

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly users: UsersService,
    private readonly sessions: SessionsService,
    private readonly passwords: PasswordHasher,
    private readonly jwt: JwtService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async signUp(
    { email, name, password }: SignUpDto,
    context: SessionContext = {},
  ): Promise<AuthResult> {
    // Hash before the transaction: argon2 is slow, and a transaction should stay short.
    const passwordHash = await this.passwords.hash(password);
    // User and first session commit together, so a failed session insert never leaves an account behind.
    const { user, issued } = await this.connection.transaction(
      async (transaction) => {
        const created = await this.users.create(
          { email, name, passwordHash },
          transaction,
        );
        return {
          user: created,
          issued: await this.sessions.create(created._id, context, transaction),
        };
      },
    );
    this.logger.log({ userId: user.id }, 'User signed up');
    return { user, tokens: await this.tokensFor(user, issued) };
  }

  async signIn(
    { email, password }: SignInDto,
    context: SessionContext = {},
  ): Promise<AuthResult> {
    const user = await this.users.findByEmailWithPasswordHash(email);
    const isLocked = !!user?.lockedUntil && user.lockedUntil > new Date();
    // A locked or unknown account still costs one hash and gets the same error, so neither is visible to the caller.
    const isValid =
      user && !isLocked
        ? await this.passwords.verify(user.passwordHash, password)
        : await this.passwords.verifyAgainstDummy(password);
    if (!user || isLocked || !isValid) {
      if (user && !isLocked) {
        await this.users.recordFailedLogin(user._id);
      }
      this.logger.warn({ locked: isLocked }, 'Sign-in failed');
      throw new UnauthorizedException(AuthErrorMessage.InvalidCredentials);
    }
    await this.users.clearFailedLogins(user._id);
    this.logger.log({ userId: user.id }, 'User signed in');
    return this.startSession(user, context);
  }

  async refresh(refreshToken: string | undefined): Promise<AuthResult | null> {
    const rotated = refreshToken
      ? await this.sessions.rotate(refreshToken)
      : null;
    if (!rotated) {
      return null;
    }
    const user = await this.users.findById(rotated.session.userId.toString());
    return user ? { user, tokens: await this.tokensFor(user, rotated) } : null;
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken) {
      await this.sessions.revoke(refreshToken);
    }
  }

  // MongoDB has no cascading delete: the user and every session go in one transaction.
  async deleteAccount(userId: string): Promise<void> {
    const user = await this.users.findById(userId);
    if (!user) {
      return;
    }
    const revoked = await this.connection.transaction(async (transaction) => {
      await this.users.deleteById(user._id, transaction);
      return this.sessions.revokeAllForUser(user._id, transaction);
    });
    this.logger.log({ userId, revokedSessions: revoked }, 'Account deleted');
  }

  private async startSession(
    user: UserDocument,
    context: SessionContext,
  ): Promise<AuthResult> {
    const issued = await this.sessions.create(user._id, context);
    return { user, tokens: await this.tokensFor(user, issued) };
  }

  private async tokensFor(
    user: UserDocument,
    { session, refreshToken }: IssuedSession,
  ): Promise<IssuedTokens> {
    const payload: AccessTokenPayload = { sub: user.id };
    return {
      accessToken: await this.jwt.signAsync(payload),
      refreshToken,
      refreshExpiresAt: session.expiresAt,
    };
  }
}
