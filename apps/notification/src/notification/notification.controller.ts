import { Controller, Get, Param, UseInterceptors } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { RetryInterceptor } from '@shopflow/common';
import {
  EVENT_PATTERNS,
  QUEUES,
  type OrderCancelledEvent,
  type OrderConfirmedEvent,
  type PaymentRefundedEvent,
} from '@shopflow/contracts';
import { NotificationService } from './notification.service';

@Controller()
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get('notifications')
  async listAll() {
    return this.notificationService.listAll();
  }

  @Get('notifications/:orderId')
  async listByOrder(@Param('orderId') orderId: string) {
    return this.notificationService.listByOrderId(orderId);
  }

  @Get('dlq')
  async listDeadLetters() {
    return this.notificationService.listDeadLetters();
  }

  @UseInterceptors(
    new RetryInterceptor({ queueName: QUEUES.NOTIFICATION_EVENTS }),
  )
  @EventPattern(EVENT_PATTERNS.ORDER_CONFIRMED)
  async onOrderConfirmed(
    @Payload() data: OrderConfirmedEvent,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    await this.notificationService.handleOrderConfirmed(data);
    channel.ack(message);
  }

  @UseInterceptors(
    new RetryInterceptor({ queueName: QUEUES.NOTIFICATION_EVENTS }),
  )
  @EventPattern(EVENT_PATTERNS.ORDER_CANCELLED)
  async onOrderCancelled(
    @Payload() data: OrderCancelledEvent,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    await this.notificationService.handleOrderCancelled(data);
    channel.ack(message);
  }

  @UseInterceptors(
    new RetryInterceptor({ queueName: QUEUES.NOTIFICATION_EVENTS }),
  )
  @EventPattern(EVENT_PATTERNS.PAYMENT_REFUNDED)
  async onPaymentRefunded(
    @Payload() data: PaymentRefundedEvent,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    await this.notificationService.handlePaymentRefunded(data);
    channel.ack(message);
  }
}
