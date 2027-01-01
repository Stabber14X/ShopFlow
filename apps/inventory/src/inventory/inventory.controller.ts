import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseInterceptors,
} from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { ZodValidationPipe } from '@shopflow/common';
import {
  EVENT_PATTERNS,
  QUEUES,
  UpsertStockDto,
  UpsertStockSchema,
  type OrderCancelledEvent,
  type OrderCreatedEvent,
} from '@shopflow/contracts';
import { RetryInterceptor } from '../messaging/retry.interceptor';
import { InventoryService } from './inventory.service';

@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get()
  async list() {
    return this.inventoryService.listStock();
  }

  @Get(':sku')
  async getBySku(@Param('sku') sku: string) {
    return this.inventoryService.getStock(sku);
  }

  @Post('stock')
  async upsertStock(
    @Body(new ZodValidationPipe(UpsertStockSchema)) body: UpsertStockDto,
  ) {
    return this.inventoryService.upsertStock(body);
  }

  @UseInterceptors(
    new RetryInterceptor({ queueName: QUEUES.INVENTORY_EVENTS }),
  )
  @EventPattern(EVENT_PATTERNS.ORDER_CREATED)
  async onOrderCreated(
    @Payload() data: OrderCreatedEvent,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    await this.inventoryService.handleOrderCreated(data);
    channel.ack(message);
  }

  @UseInterceptors(
    new RetryInterceptor({ queueName: QUEUES.INVENTORY_EVENTS }),
  )
  @EventPattern(EVENT_PATTERNS.ORDER_CANCELLED)
  async onOrderCancelled(
    @Payload() data: OrderCancelledEvent,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    await this.inventoryService.handleOrderCancelled(data);
    channel.ack(message);
  }
}
