import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { getServicePort, loadServiceEnv } from '@shopflow/common';
import { AppModule } from './app.module';

async function bootstrap() {
  loadServiceEnv('auth');
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  const port = getServicePort('AUTH_PORT', 3001);
  await app.listen(port);
  console.log(`[Auth] Listening on http://localhost:${port}`);
}

bootstrap();
