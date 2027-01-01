import { Controller, Get, Param, UseInterceptors } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { RetryInterceptor } from '@shopflow/common';
import {
  EVENT_PATTERNS,
  QUEUES,
  type InventoryReservedEvent,
  type OrderCancelledEvent,
} from '@shopflow/contracts';
import { PaymentService } from './payment.service';

@Controller('payments')
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Get(':orderId')
  async getByOrder(@Param('orderId') orderId: string) {
    return this.paymentService.getByOrderId(orderId);
  }

  @UseInterceptors(
    new RetryInterceptor({ queueName: QUEUES.PAYMENT_EVENTS }),
  )
  @EventPattern(EVENT_PATTERNS.INVENTORY_RESERVED)
  async onInventoryReserved(
    @Payload() data: InventoryReservedEvent,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    await this.paymentService.handleInventoryReserved(data);
    channel.ack(message);
  }

  @UseInterceptors(
    new RetryInterceptor({ queueName: QUEUES.PAYMENT_EVENTS }),
  )
  @EventPattern(EVENT_PATTERNS.ORDER_CANCELLED)
  async onOrderCancelled(
    @Payload() data: OrderCancelledEvent,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    await this.paymentService.handleOrderCancelled(data);
    channel.ack(message);
  }
}
