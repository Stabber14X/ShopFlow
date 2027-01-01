import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions } from '@nestjs/microservices';
import { getServicePort, loadServiceEnv } from '@shopflow/common';
import { QUEUES, createEventConsumerRmqOptions } from '@shopflow/contracts';
import { AppModule } from './app.module';

async function bootstrap() {
  loadServiceEnv('payment');
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  app.connectMicroservice<MicroserviceOptions>(
    createEventConsumerRmqOptions(QUEUES.PAYMENT_EVENTS),
  );

  await app.startAllMicroservices();

  const port = getServicePort('PAYMENT_PORT', 3004);
  await app.listen(port);
  console.log(`[Payment] Listening on http://localhost:${port}`);
}

bootstrap();
