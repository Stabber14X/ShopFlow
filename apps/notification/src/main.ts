import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions } from '@nestjs/microservices';
import { getServicePort, loadServiceEnv } from '@shopflow/common';
import { QUEUES, createEventConsumerRmqOptions } from '@shopflow/contracts';
import { AppModule } from './app.module';

async function bootstrap() {
  loadServiceEnv('notification');
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  app.connectMicroservice<MicroserviceOptions>(
    createEventConsumerRmqOptions(QUEUES.NOTIFICATION_EVENTS),
  );

  await app.startAllMicroservices();

  const port = getServicePort('NOTIFICATION_PORT', 3005);
  await app.listen(port);
  console.log(`[Notification] Listening on http://localhost:${port}`);
}

bootstrap();
