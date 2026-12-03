import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUserId } from '../common/current-user-id.decorator.js';
import { Public } from '../common/public.decorator.js';
import { AuthRoute, RoutePrefix } from '../common/routes.js';
import { STRICT_LIMITS, ThrottlerName } from './throttling.js';
import { AppConfigService } from '../config/env.validation.js';
import { toUserResponse, UserResponseDto } from '../users/user-response.dto.js';
import {
  clearAuthCookies,
  cookieNamesFor,
  readCookie,
  setAuthCookies,
} from './auth-cookies.js';
import { AuthService, type AuthResult } from './auth.service.js';
import { SignInDto } from './dto/sign-in.dto.js';
import { SignUpDto } from './dto/sign-up.dto.js';

// request.ip honours TRUST_PROXY_HOPS, so behind the load balancer it is the client, not the proxy.
const sessionContext = (request: Request) => ({
  userAgent: request.get('user-agent'),
  ip: request.ip,
});

@ApiTags(RoutePrefix.Auth)
@Controller(RoutePrefix.Auth)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: AppConfigService,
  ) {}

  @Public()
  @Post(AuthRoute.SignUp)
  @Throttle(STRICT_LIMITS.signUp)
  @SkipThrottle({ [ThrottlerName.SignInEmail]: true })
  @ApiCreatedResponse({ type: UserResponseDto })
  @ApiBadRequestResponse()
  @ApiConflictResponse()
  @ApiTooManyRequestsResponse()
  async signUp(
    @Body() dto: SignUpDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<UserResponseDto> {
    return this.respond(
      response,
      await this.auth.signUp(dto, sessionContext(request)),
    );
  }

  @Public()
  @Post(AuthRoute.SignIn)
  @HttpCode(HttpStatus.OK)
  @Throttle(STRICT_LIMITS.signIn)
  @ApiOkResponse({ type: UserResponseDto })
  @ApiBadRequestResponse()
  @ApiUnauthorizedResponse()
  @ApiTooManyRequestsResponse()
  async signIn(
    @Body() dto: SignInDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<UserResponseDto> {
    return this.respond(
      response,
      await this.auth.signIn(dto, sessionContext(request)),
    );
  }

  @Public()
  @Post(AuthRoute.Refresh)
  @HttpCode(HttpStatus.OK)
  @Throttle(STRICT_LIMITS.refresh)
  @ApiOkResponse({ type: UserResponseDto })
  @ApiUnauthorizedResponse()
  @ApiTooManyRequestsResponse()
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<UserResponseDto> {
    const result = await this.auth.refresh(this.refreshCookie(request));
    if (!result) {
      clearAuthCookies(response, this.nodeEnv);
      throw new UnauthorizedException();
    }
    return this.respond(response, result);
  }

  @Public()
  @Post(AuthRoute.Logout)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(this.refreshCookie(request));
    clearAuthCookies(response, this.nodeEnv);
  }

  // Not public: the AuthGuard runs, so only the signed-in user can delete their own account.
  @Delete(AuthRoute.Account)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth()
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse()
  async deleteAccount(
    @CurrentUserId() userId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.deleteAccount(userId);
    clearAuthCookies(response, this.nodeEnv);
  }

  private get nodeEnv() {
    return this.config.get('NODE_ENV', { infer: true });
  }

  private get accessTtlSeconds() {
    return this.config.get('ACCESS_TOKEN_TTL_SECONDS', { infer: true });
  }

  private refreshCookie(request: Request) {
    return readCookie(request, cookieNamesFor(this.nodeEnv).refresh);
  }

  private respond(response: Response, { user, tokens }: AuthResult) {
    setAuthCookies(response, this.nodeEnv, tokens, this.accessTtlSeconds);
    return toUserResponse(user);
  }
}
