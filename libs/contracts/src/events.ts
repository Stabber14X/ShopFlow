import { z } from 'zod';
import { OrderItemSchema } from './dto';

export const EVENT_PATTERNS = {
  ORDER_CREATED: 'order.created',
  INVENTORY_RESERVED: 'inventory.reserved',
  INVENTORY_RESERVATION_FAILED: 'inventory.reservation_failed',
  PAYMENT_SUCCEEDED: 'payment.succeeded',
  PAYMENT_FAILED: 'payment.failed',
  PAYMENT_REFUNDED: 'payment.refunded',
  ORDER_CONFIRMED: 'order.confirmed',
  ORDER_CANCELLED: 'order.cancelled',
} as const;

export const MESSAGE_PATTERNS = {
  SHIPMENT_FIND: 'shipment.find',
} as const;

export const BaseEventSchema = z.object({
  eventId: z.string().uuid(),
  orderId: z.string().uuid(),
  correlationId: z.string().optional(),
  occurredAt: z.string(),
});

export const OrderCreatedEventSchema = BaseEventSchema.extend({
  userId: z.string().uuid(),
  items: z.array(OrderItemSchema).min(1),
  total: z.number().nonnegative(),
});
export type OrderCreatedEvent = z.infer<typeof OrderCreatedEventSchema>;

export const InventoryReservedEventSchema = BaseEventSchema.extend({
  userId: z.string().uuid(),
  items: z.array(OrderItemSchema).min(1),
  total: z.number().nonnegative(),
});
export type InventoryReservedEvent = z.infer<typeof InventoryReservedEventSchema>;

export const InventoryReservationFailedEventSchema = BaseEventSchema.extend({
  userId: z.string().uuid(),
  reason: z.string(),
});
export type InventoryReservationFailedEvent = z.infer<
  typeof InventoryReservationFailedEventSchema
>;

export const PaymentSucceededEventSchema = BaseEventSchema.extend({
  paymentId: z.string().uuid(),
  userId: z.string().uuid(),
  amount: z.number().nonnegative(),
});
export type PaymentSucceededEvent = z.infer<typeof PaymentSucceededEventSchema>;

export const PaymentFailedEventSchema = BaseEventSchema.extend({
  paymentId: z.string().uuid(),
  userId: z.string().uuid(),
  amount: z.number().nonnegative(),
  reason: z.string(),
});
export type PaymentFailedEvent = z.infer<typeof PaymentFailedEventSchema>;

export const PaymentRefundedEventSchema = BaseEventSchema.extend({
  paymentId: z.string().uuid(),
  userId: z.string().uuid(),
  amount: z.number().nonnegative(),
  reason: z.string(),
});
export type PaymentRefundedEvent = z.infer<typeof PaymentRefundedEventSchema>;

export const OrderConfirmedEventSchema = BaseEventSchema.extend({
  userId: z.string().uuid(),
  total: z.number().nonnegative(),
});
export type OrderConfirmedEvent = z.infer<typeof OrderConfirmedEventSchema>;

export const OrderCancelledEventSchema = BaseEventSchema.extend({
  userId: z.string().uuid(),
  reason: z.string(),
});
export type OrderCancelledEvent = z.infer<typeof OrderCancelledEventSchema>;

export const ShipmentFindRequestSchema = z.object({
  orderId: z.string().uuid(),
  correlationId: z.string().optional(),
});
export type ShipmentFindRequest = z.infer<typeof ShipmentFindRequestSchema>;

export const ShipmentFindResponseSchema = z.object({
  orderId: z.string().uuid(),
  status: z.string(),
  carrier: z.string(),
  trackingNumber: z.string(),
  estimatedDelivery: z.string(),
});
export type ShipmentFindResponse = z.infer<typeof ShipmentFindResponseSchema>;
