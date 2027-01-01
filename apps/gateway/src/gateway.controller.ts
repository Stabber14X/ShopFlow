import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import {
  JwtAuthGuard,
  RequestWithContext,
  ZodValidationPipe,
} from '@shopflow/common';
import {
  CreateOrderDto,
  CreateOrderSchema,
  LoginDto,
  LoginSchema,
  RegisterDto,
  RegisterSchema,
  UpsertStockDto,
  UpsertStockSchema,
} from '@shopflow/contracts';
import { ProxyService } from './proxy/proxy.service';

@Controller('api')
export class GatewayController {
  private readonly authUrl =
    process.env.AUTH_SERVICE_URL || 'http://localhost:3001';
  private readonly ordersUrl =
    process.env.ORDERS_SERVICE_URL || 'http://localhost:3002';
  private readonly inventoryUrl =
    process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003';
  private readonly paymentUrl =
    process.env.PAYMENT_SERVICE_URL || 'http://localhost:3004';
  private readonly notificationUrl =
    process.env.NOTIFICATION_SERVICE_URL || 'http://localhost:3005';

  constructor(private readonly proxy: ProxyService) {}

  @Post('auth/register')
  async register(
    @Body(new ZodValidationPipe(RegisterSchema)) body: RegisterDto,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const result = await this.proxy.forward(`${this.authUrl}/api/auth/register`, {
      method: 'POST',
      body,
      correlationId: req.correlationId,
    });
    res.status(result.status).json(result.data);
  }

  @Post('auth/login')
  async login(
    @Body(new ZodValidationPipe(LoginSchema)) body: LoginDto,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const result = await this.proxy.forward(`${this.authUrl}/api/auth/login`, {
      method: 'POST',
      body,
      correlationId: req.correlationId,
    });
    res.status(result.status).json(result.data);
  }

  @UseGuards(JwtAuthGuard)
  @Post('orders')
  async createOrder(
    @Body(new ZodValidationPipe(CreateOrderSchema)) body: CreateOrderDto,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const result = await this.proxy.forward(`${this.ordersUrl}/api/orders`, {
      method: 'POST',
      body,
      correlationId: req.correlationId,
      authorization: req.headers.authorization,
    });
    res.status(result.status).json(result.data);
  }

  @UseGuards(JwtAuthGuard)
  @Get('orders')
  async listOrders(@Req() req: RequestWithContext, @Res() res: Response) {
    const result = await this.proxy.forward(`${this.ordersUrl}/api/orders`, {
      method: 'GET',
      correlationId: req.correlationId,
      authorization: req.headers.authorization,
    });
    res.status(result.status).json(result.data);
  }

  @UseGuards(JwtAuthGuard)
  @Get('orders/:id')
  async getOrder(
    @Param('id') id: string,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const result = await this.proxy.forward(
      `${this.ordersUrl}/api/orders/${encodeURIComponent(id)}`,
      {
        method: 'GET',
        correlationId: req.correlationId,
        authorization: req.headers.authorization,
      },
    );
    res.status(result.status).json(result.data);
  }

  @UseGuards(JwtAuthGuard)
  @Get('orders/:id/shipment')
  async getOrderShipment(
    @Param('id') id: string,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const result = await this.proxy.forward(
      `${this.ordersUrl}/api/orders/${encodeURIComponent(id)}/shipment`,
      {
        method: 'GET',
        correlationId: req.correlationId,
        authorization: req.headers.authorization,
        timeoutMs: 6_000,
      },
    );
    res.status(result.status).json(result.data);
  }

  @UseGuards(JwtAuthGuard)
  @Get('inventory')
  async listInventory(@Req() req: RequestWithContext, @Res() res: Response) {
    const result = await this.proxy.forward(`${this.inventoryUrl}/inventory`, {
      method: 'GET',
      correlationId: req.correlationId,
      authorization: req.headers.authorization,
    });
    res.status(result.status).json(result.data);
  }

  @UseGuards(JwtAuthGuard)
  @Get('inventory/:sku')
  async getStock(
    @Param('sku') sku: string,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const result = await this.proxy.forward(
      `${this.inventoryUrl}/inventory/${encodeURIComponent(sku)}`,
      {
        method: 'GET',
        correlationId: req.correlationId,
        authorization: req.headers.authorization,
      },
    );
    res.status(result.status).json(result.data);
  }

  @UseGuards(JwtAuthGuard)
  @Post('inventory/stock')
  async upsertStock(
    @Body(new ZodValidationPipe(UpsertStockSchema)) body: UpsertStockDto,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const result = await this.proxy.forward(
      `${this.inventoryUrl}/inventory/stock`,
      {
        method: 'POST',
        body,
        correlationId: req.correlationId,
        authorization: req.headers.authorization,
      },
    );
    res.status(result.status).json(result.data);
  }

  @UseGuards(JwtAuthGuard)
  @Get('payments/:orderId')
  async getPayment(
    @Param('orderId') orderId: string,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const result = await this.proxy.forward(
      `${this.paymentUrl}/payments/${encodeURIComponent(orderId)}`,
      {
        method: 'GET',
        correlationId: req.correlationId,
        authorization: req.headers.authorization,
      },
    );
    res.status(result.status).json(result.data);
  }

  @UseGuards(JwtAuthGuard)
  @Get('notifications/:orderId')
  async getNotifications(
    @Param('orderId') orderId: string,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const result = await this.proxy.forward(
      `${this.notificationUrl}/notifications/${encodeURIComponent(orderId)}`,
      {
        method: 'GET',
        correlationId: req.correlationId,
        authorization: req.headers.authorization,
      },
    );
    res.status(result.status).json(result.data);
  }
}
