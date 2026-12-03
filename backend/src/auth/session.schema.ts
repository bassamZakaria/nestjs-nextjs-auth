import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { User } from '../users/user.schema.js';

export const USER_AGENT_MAX_LENGTH = 512;

// timestamps adds createdAt (sign-in time) and updatedAt (last rotation) for a sessions page and audits.
@Schema({ timestamps: true })
export class Session {
  // Indexed for "sign out everywhere", a sessions list and account deletion, which all query by user.
  @Prop({ type: Types.ObjectId, ref: User.name, required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  familyHash: string;

  @Prop({ required: true })
  tokenHash: string;

  // The secret this one replaced, accepted once more for a short grace window so a lost refresh response does not sign the user out.
  @Prop({ type: String, default: null })
  previousHash: string | null;

  @Prop({ type: Date, default: null })
  rotatedAt: Date | null;

  @Prop({ type: Date, required: true })
  lastUsedAt: Date;

  @Prop({ type: String, default: null, maxlength: USER_AGENT_MAX_LENGTH })
  userAgent: string | null;

  @Prop({ type: String, default: null })
  ip: string | null;

  @Prop({ required: true, expires: 0 })
  expiresAt: Date;
}

export type SessionDocument = HydratedDocument<Session>;

export const SessionSchema = SchemaFactory.createForClass(Session);
