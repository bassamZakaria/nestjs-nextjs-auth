import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { RoutePrefix } from './common/routes.js';
import { AppConfigService, NodeEnv } from './config/env.validation.js';

const setUpSwagger = (app: NestExpressApplication) => {
  const document = new DocumentBuilder()
    .setTitle('Auth API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup(RoutePrefix.Docs, app, () =>
    SwaggerModule.createDocument(app, document),
  );
};

export const configureApp = (app: NestExpressApplication) => {
  const config = app.get(AppConfigService);
  const nodeEnv = config.get('NODE_ENV', { infer: true });

  app.useLogger(app.get(Logger));
  app.set('trust proxy', config.get('TRUST_PROXY_HOPS', { infer: true }));
  app.use(helmet());
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.setGlobalPrefix(RoutePrefix.Api);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
  if (nodeEnv !== NodeEnv.Production) {
    setUpSwagger(app);
  }
  return app;
};
