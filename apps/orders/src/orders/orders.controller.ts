import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Req,
  UseGuards,
  UseInterceptors,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  Ctx,
  EventPattern,
  MessagePattern,
  Payload,
  RmqContext,
} from '@nestjs/microservices';
import {
  RequestWithContext,
  RetryInterceptor,
} from '@shopflow/common';
import {
  CreateOrderDto,
  CreateOrderSchema,
  EVENT_PATTERNS,
  MESSAGE_PATTERNS,
  QUEUES,
  type InventoryReservationFailedEvent,
  type PaymentFailedEvent,
  type PaymentSucceededEvent,
  type ShipmentFindRequest,
} from '@shopflow/contracts';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';
import { OrdersService } from './orders.service';

@Controller('api/orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @UseGuards(JwtAuthGuard)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createOrder(
    @Body(new ZodValidationPipe(CreateOrderSchema)) body: CreateOrderDto,
    @Req() req: RequestWithContext,
  ) {
    const userId = req.user!.userId;
    return this.ordersService.createOrder(
      userId,
      body.items,
      req.correlationId,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  async listOrders(@Req() req: RequestWithContext) {
    return this.ordersService.listByUser(req.user!.userId);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  async getOrder(@Param('id') id: string) {
    return this.ordersService.findById(id);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/shipment')
  async getShipment(@Param('id') id: string, @Req() req: RequestWithContext) {
    return this.ordersService.findShipmentByOrderId(id, req.correlationId);
  }

  @UseInterceptors(
    new RetryInterceptor({ queueName: QUEUES.ORDERS_EVENTS }),
  )
  @EventPattern(EVENT_PATTERNS.PAYMENT_SUCCEEDED)
  async onPaymentSucceeded(
    @Payload() data: PaymentSucceededEvent,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    await this.ordersService.handlePaymentSucceeded(data);
    channel.ack(message);
  }

  @UseInterceptors(
    new RetryInterceptor({ queueName: QUEUES.ORDERS_EVENTS }),
  )
  @EventPattern(EVENT_PATTERNS.INVENTORY_RESERVATION_FAILED)
  async onInventoryReservationFailed(
    @Payload() data: InventoryReservationFailedEvent,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    await this.ordersService.handleOrderCancellation(data);
    channel.ack(message);
  }

  @UseInterceptors(
    new RetryInterceptor({ queueName: QUEUES.ORDERS_EVENTS }),
  )
  @EventPattern(EVENT_PATTERNS.PAYMENT_FAILED)
  async onPaymentFailed(
    @Payload() data: PaymentFailedEvent,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    await this.ordersService.handleOrderCancellation(data);
    channel.ack(message);
  }

  @MessagePattern(MESSAGE_PATTERNS.SHIPMENT_FIND)
  async onShipmentFind(
    @Payload() data: ShipmentFindRequest,
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    try {
      const shipment = await this.ordersService.resolveShipment(data.orderId);
      channel.ack(message);
      return shipment;
    } catch (error) {
      channel.nack(message, false, false);
      throw error;
    }
  }
}
