import {
  ConflictException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  isObjectIdOrHexString,
  mongo,
  type ClientSession,
  type Model,
  type Types,
} from 'mongoose';
import { EMAIL_COLLATION, User, type UserDocument } from './user.schema.js';

const DUPLICATE_KEY_ERROR = 11000;

export const MAX_FAILED_LOGINS = 10;
export const LOCKOUT_MS = 15 * 60 * 1000;

export enum UsersErrorMessage {
  EmailTaken = 'Email is already registered',
}

export type NewUser = Pick<User, 'email' | 'name' | 'passwordHash'>;

@Injectable()
export class UsersService implements OnModuleInit {
  constructor(@InjectModel(User.name) private readonly users: Model<User>) {}

  async onModuleInit() {
    await this.users.init();
  }

  async create(user: NewUser, session?: ClientSession): Promise<UserDocument> {
    try {
      // The array form is the one create() accepts options with, here the transaction session.
      const [created] = await this.users.create([user], { session });
      return created;
    } catch (error) {
      if (
        error instanceof mongo.MongoServerError &&
        error.code === DUPLICATE_KEY_ERROR
      ) {
        throw new ConflictException(UsersErrorMessage.EmailTaken);
      }
      throw error;
    }
  }

  findByEmailWithPasswordHash(email: string) {
    return this.users
      .findOne({ email })
      .collation(EMAIL_COLLATION)
      .select('+passwordHash +failedLogins +lockedUntil')
      .exec();
  }

  async findById(id: string): Promise<UserDocument | null> {
    if (!isObjectIdOrHexString(id)) {
      return null;
    }
    return this.users.findById(id).exec();
  }

  // Two atomic steps, so concurrent failures are all counted and only one of them sets the lock.
  async recordFailedLogin(userId: Types.ObjectId): Promise<void> {
    const updated = await this.users
      .findOneAndUpdate(
        { _id: userId },
        { $inc: { failedLogins: 1 } },
        { returnDocument: 'after', projection: { failedLogins: 1 } },
      )
      .exec();
    if (updated && updated.failedLogins >= MAX_FAILED_LOGINS) {
      await this.users
        .updateOne(
          { _id: userId, failedLogins: { $gte: MAX_FAILED_LOGINS } },
          {
            $set: {
              failedLogins: 0,
              lockedUntil: new Date(Date.now() + LOCKOUT_MS),
            },
          },
        )
        .exec();
    }
  }

  async clearFailedLogins(userId: Types.ObjectId): Promise<void> {
    await this.users
      .updateOne(
        {
          _id: userId,
          $or: [{ failedLogins: { $gt: 0 } }, { lockedUntil: { $ne: null } }],
        },
        { $set: { failedLogins: 0, lockedUntil: null } },
      )
      .exec();
  }

  async deleteById(
    userId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<boolean> {
    const { deletedCount } = await this.users
      .deleteOne({ _id: userId }, { session })
      .exec();
    return deletedCount > 0;
  }
}
