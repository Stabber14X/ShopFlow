import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions } from '@nestjs/microservices';
import { getServicePort, loadServiceEnv } from '@shopflow/common';
import {
  QUEUES,
  createEventConsumerRmqOptions,
  createRequestsRmqOptions,
} from '@shopflow/contracts';
import { AppModule } from './app.module';

async function bootstrap() {
  loadServiceEnv('orders');
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  app.connectMicroservice<MicroserviceOptions>(
    createEventConsumerRmqOptions(QUEUES.ORDERS_EVENTS),
  );

  if (process.env.FULFILLMENT_HANDLER_DISABLED !== 'true') {
    app.connectMicroservice<MicroserviceOptions>(
      createRequestsRmqOptions(QUEUES.FULFILLMENT_REQUESTS),
    );
  }

  await app.startAllMicroservices();

  const port = getServicePort('ORDERS_PORT', 3002);
  await app.listen(port);
  console.log(`[Orders] Listening on http://localhost:${port}`);
}

bootstrap();
