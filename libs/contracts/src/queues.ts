import { Transport, type RmqOptions } from '@nestjs/microservices';

type QueueOptions = NonNullable<RmqOptions['options']>['queueOptions'];

export const REQUEST_TIMEOUT_MS = 3_000;

export const FULFILLMENT_EXCHANGE = 'shopflow.events';
export const FULFILLMENT_EVENTS_QUEUE = 'fulfillment.events';
export const FULFILLMENT_DLQ = 'fulfillment.events.dead';
export const FULFILLMENT_REQUESTS_QUEUE = 'fulfillment.requests';

export const QUEUES = {
  FULFILLMENT_EVENTS: FULFILLMENT_EVENTS_QUEUE,
  FULFILLMENT_DLQ,
  FULFILLMENT_REQUESTS: FULFILLMENT_REQUESTS_QUEUE,
  INVENTORY_EVENTS: 'fulfillment.events.inventory',
  PAYMENT_EVENTS: 'fulfillment.events.payment',
  ORDERS_EVENTS: 'fulfillment.events.orders',
  NOTIFICATION_EVENTS: 'fulfillment.events.notification',
} as const;

/**
 * Shared queue options for all fulfillment event queues.
 * Rule (Spec 5.3.1): Producers and consumers MUST use identical queue options
 * to prevent RabbitMQ PRECONDITION_FAILED channel errors.
 */
export const fulfillmentEventsQueueOptions: QueueOptions = {
  durable: true,
  arguments: {
    'x-delivery-limit': 5,
  },
  deadLetterExchange: '',
  deadLetterRoutingKey: FULFILLMENT_DLQ,
};

export const fulfillmentRequestsQueueOptions: QueueOptions = {
  durable: true,
  messageTtl: REQUEST_TIMEOUT_MS,
};

export const fulfillmentDlqOptions: QueueOptions = {
  durable: true,
};

export function getRabbitMqUrl(): string {
  return process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
}

export function getFulfillmentExchange(): string {
  return process.env.FULFILLMENT_EXCHANGE || FULFILLMENT_EXCHANGE;
}

export function getFulfillmentDlq(): string {
  return process.env.FULFILLMENT_DLQ || FULFILLMENT_DLQ;
}

export function getFulfillmentRequestsQueue(): string {
  return process.env.FULFILLMENT_REQUESTS_QUEUE || FULFILLMENT_REQUESTS_QUEUE;
}

export function createEventPublisherRmqOptions(
  exchange = getFulfillmentExchange(),
  queue = FULFILLMENT_EVENTS_QUEUE,
  urls: string[] = [getRabbitMqUrl()],
): RmqOptions {
  return {
    transport: Transport.RMQ,
    options: {
      urls,
      queue,
      queueOptions: {
        ...fulfillmentEventsQueueOptions,
        deadLetterRoutingKey: getFulfillmentDlq(),
      },
      exchange,
      exchangeType: 'topic',
      wildcards: true,
      persistent: true,
    },
  };
}

export function createEventConsumerRmqOptions(
  queue: string,
  exchange = getFulfillmentExchange(),
  urls: string[] = [getRabbitMqUrl()],
): RmqOptions {
  return {
    transport: Transport.RMQ,
    options: {
      urls,
      queue,
      noAck: false,
      prefetchCount: 10,
      queueOptions: {
        ...fulfillmentEventsQueueOptions,
        deadLetterRoutingKey: getFulfillmentDlq(),
      },
      exchange,
      exchangeType: 'topic',
      wildcards: true,
    },
  };
}

export function createRequestsRmqOptions(
  queue = getFulfillmentRequestsQueue(),
  urls: string[] = [getRabbitMqUrl()],
  noAck = false,
): RmqOptions {
  return {
    transport: Transport.RMQ,
    options: {
      urls,
      queue,
      noAck,
      queueOptions: fulfillmentRequestsQueueOptions,
    },
  };
}

export function createDlqConsumerRmqOptions(
  queue = getFulfillmentDlq(),
  urls: string[] = [getRabbitMqUrl()],
): RmqOptions {
  return {
    transport: Transport.RMQ,
    options: {
      urls,
      queue,
      noAck: false,
      queueOptions: fulfillmentDlqOptions,
    },
  };
}
