import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { getServicePort, loadServiceEnv } from '@shopflow/common';
import { AppModule } from './app.module';

async function bootstrap() {
  loadServiceEnv('gateway');
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  const port = getServicePort('GATEWAY_PORT', 3000);
  await app.listen(port);
  console.log(`[Gateway] Listening on http://localhost:${port}`);
}

bootstrap();
