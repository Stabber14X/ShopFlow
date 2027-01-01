import {
  OnModuleInit,
  OnApplicationBootstrap,
  OnModuleDestroy,
  BeforeApplicationShutdown,
  OnApplicationShutdown,
} from '@nestjs/common';

export abstract class LifecycleAwareModule
  implements
    OnModuleInit,
    OnApplicationBootstrap,
    OnModuleDestroy,
    BeforeApplicationShutdown,
    OnApplicationShutdown
{
  protected abstract readonly serviceName: string;

  onModuleInit(): void {
    console.log(
      `[Lifecycle][${this.serviceName}] onModuleInit — modules initialized`,
    );
  }

  onApplicationBootstrap(): void {
    console.log(
      `[Lifecycle][${this.serviceName}] onApplicationBootstrap — all modules ready, starting listener`,
    );
  }

  onModuleDestroy(): void {
    console.log(
      `[Lifecycle][${this.serviceName}] onModuleDestroy — closing DB pool, RabbitMQ channel`,
    );
  }

  beforeApplicationShutdown(signal?: string): void {
    console.log(
      `[Lifecycle][${this.serviceName}] beforeApplicationShutdown — signal: ${signal}, draining in-flight`,
    );
  }

  onApplicationShutdown(signal?: string): void {
    console.log(
      `[Lifecycle][${this.serviceName}] onApplicationShutdown — cleanup complete, signal: ${signal}`,
    );
  }
}
