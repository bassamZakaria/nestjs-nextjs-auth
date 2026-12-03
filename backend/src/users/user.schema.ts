import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

// Case-insensitive comparison, so uniqueness holds even if a write ever skips the lowercase setter.
export const EMAIL_COLLATION = { locale: 'en', strength: 2 } as const;

@Schema({
  timestamps: true,
  toJSON: {
    transform: (_document, serialised: Record<string, unknown>) => {
      delete serialised.passwordHash;
      return serialised;
    },
  },
})
export class User {
  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, select: false })
  passwordHash: string;

  // No verification flow yet: null until one exists, so the field is ready for it.
  @Prop({ type: Date, default: null })
  emailVerifiedAt: Date | null;

  // Lets a future password change revoke sessions and tokens issued before it.
  @Prop({ type: Date, required: true, default: () => new Date() })
  passwordChangedAt: Date;

  @Prop({ type: Number, default: 0, select: false })
  failedLogins: number;

  @Prop({ type: Date, default: null, select: false })
  lockedUntil: Date | null;
}

export type UserDocument = HydratedDocument<User>;

export const UserSchema = SchemaFactory.createForClass(User);

// Named so it does not clash with the old case-sensitive email_1 index on an existing database (drop that one in a migration).
UserSchema.index(
  { email: 1 },
  { unique: true, collation: EMAIL_COLLATION, name: 'email_unique_ci' },
);
