import { z } from 'zod';

export const OrderStatusSchema = z.enum(['PENDING', 'CONFIRMED', 'CANCELLED']);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const PaymentStatusSchema = z.enum(['SUCCEEDED', 'FAILED', 'REFUNDED']);
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;

export const NotificationTypeSchema = z.enum([
  'ORDER_CONFIRMED',
  'ORDER_CANCELLED',
  'PAYMENT_REFUNDED',
]);
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

export const RegisterSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});
export type RegisterDto = z.infer<typeof RegisterSchema>;

export const LoginSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});
export type LoginDto = z.infer<typeof LoginSchema>;

export interface AuthResponseDto {
  accessToken: string;
  userId: string;
}

export interface JwtPayload {
  sub: string;
  userId: string;
  email: string;
  roles: string[];
  iat?: number;
  exp?: number;
}

export const OrderItemSchema = z.object({
  sku: z.string().min(1, 'SKU is required'),
  quantity: z.number().int().positive('Quantity must be a positive integer'),
  unitPrice: z.number().positive('Unit price must be positive'),
});
export type OrderItem = z.infer<typeof OrderItemSchema>;

export const CreateOrderSchema = z.object({
  items: z.array(OrderItemSchema).min(1, 'Order must contain at least one item'),
});
export type CreateOrderDto = z.infer<typeof CreateOrderSchema>;

export const UpsertStockSchema = z.object({
  sku: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().min(0),
  unitPrice: z.number().min(0).default(0),
});
export type UpsertStockDto = z.infer<typeof UpsertStockSchema>;

export function calculateOrderTotal(items: OrderItem[]): number {
  const sum = items.reduce((acc, item) => acc + item.quantity * item.unitPrice, 0);
  return Math.round(sum * 100) / 100;
}
