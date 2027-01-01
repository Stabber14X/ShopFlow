import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions } from '@nestjs/microservices';
import { getServicePort, loadServiceEnv } from '@shopflow/common';
import { QUEUES, createEventConsumerRmqOptions } from '@shopflow/contracts';
import { AppModule } from './app.module';

async function bootstrap() {
  loadServiceEnv('inventory');
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  app.connectMicroservice<MicroserviceOptions>(
    createEventConsumerRmqOptions(QUEUES.INVENTORY_EVENTS),
  );

  await app.startAllMicroservices();

  const port = getServicePort('INVENTORY_PORT', 3003);
  await app.listen(port);
  console.log(`[Inventory] Listening on http://localhost:${port}`);
}

bootstrap();
