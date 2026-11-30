import { ApiProperty } from '@nestjs/swagger';
import {
  toUserResponse,
  UserResponseDto,
} from '../../users/user-response.dto.js';
import type { AuthResult } from '../auth.service.js';

export class AuthResponseDto {
  @ApiProperty({ type: UserResponseDto })
  user: UserResponseDto;

  @ApiProperty({ description: 'Short-lived JWT for the Authorization header' })
  accessToken: string;

  @ApiProperty({ description: 'Single-use token for POST /api/auth/refresh' })
  refreshToken: string;
}

export const toAuthResponse = ({
  user,
  tokens,
}: AuthResult): AuthResponseDto => ({
  user: toUserResponse(user),
  accessToken: tokens.accessToken,
  refreshToken: tokens.refreshToken,
});
