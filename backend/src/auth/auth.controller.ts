import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { Public } from '../common/public.decorator.js';
import { AuthRoute, RoutePrefix } from '../common/routes.js';
import { STRICT_LIMITS, ThrottlerName } from './throttling.js';
import { AuthService } from './auth.service.js';
import { AuthResponseDto, toAuthResponse } from './dto/auth-response.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { SignInDto } from './dto/sign-in.dto.js';
import { SignUpDto } from './dto/sign-up.dto.js';

@ApiTags(RoutePrefix.Auth)
@Public()
@Controller(RoutePrefix.Auth)
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post(AuthRoute.SignUp)
  @Throttle(STRICT_LIMITS.signUp)
  @SkipThrottle({ [ThrottlerName.SignInEmail]: true })
  @ApiCreatedResponse({ type: AuthResponseDto })
  @ApiBadRequestResponse()
  @ApiConflictResponse()
  @ApiTooManyRequestsResponse()
  async signUp(@Body() dto: SignUpDto): Promise<AuthResponseDto> {
    return toAuthResponse(await this.auth.signUp(dto));
  }

  @Post(AuthRoute.SignIn)
  @HttpCode(HttpStatus.OK)
  @Throttle(STRICT_LIMITS.signIn)
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiBadRequestResponse()
  @ApiUnauthorizedResponse()
  @ApiTooManyRequestsResponse()
  async signIn(@Body() dto: SignInDto): Promise<AuthResponseDto> {
    return toAuthResponse(await this.auth.signIn(dto));
  }

  @Post(AuthRoute.Refresh)
  @HttpCode(HttpStatus.OK)
  @Throttle(STRICT_LIMITS.refresh)
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiBadRequestResponse()
  @ApiUnauthorizedResponse()
  @ApiTooManyRequestsResponse()
  async refresh(
    @Body() { refreshToken }: RefreshTokenDto,
  ): Promise<AuthResponseDto> {
    const result = await this.auth.refresh(refreshToken);
    if (!result) {
      throw new UnauthorizedException();
    }
    return toAuthResponse(result);
  }

  @Post(AuthRoute.Logout)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiBadRequestResponse()
  async logout(@Body() { refreshToken }: RefreshTokenDto): Promise<void> {
    await this.auth.logout(refreshToken);
  }
}
