import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export const REFRESH_TOKEN_MAX_LENGTH = 200;

export class RefreshTokenDto {
  @ApiProperty({ maxLength: REFRESH_TOKEN_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(REFRESH_TOKEN_MAX_LENGTH)
  refreshToken: string;
}
