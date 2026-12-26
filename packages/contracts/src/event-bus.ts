import { DomainEventSchema, type DomainEvent, type StreamName } from "./events.js";

/**
 * Minimal structural subset of an ioredis client required for Redis Streams.
 * Using a structural interface keeps @jammu/contracts free of runtime ioredis imports
 * while remaining 100% compatible with ioredis.Redis instances.
 */
export interface RedisStreamClient {
  xadd(
    key: string,
    id: string,
    ...args: (string | number)[]
  ): Promise<string | null>;
  xgroup(
    command: "CREATE",
    key: string,
    groupname: string,
    id: string,
    mkstream?: "MKSTREAM",
  ): Promise<unknown>;
  xreadgroup(
    ...args: (string | number)[]
  ): Promise<Array<[string, Array<[string, string[]]>]> | null>;
  xack(key: string, group: string, ...ids: string[]): Promise<number>;
}

export interface SubscribeEventsOptions {
  stream: StreamName | string;
  group: string;
  consumer: string;
  count?: number;
  blockMs?: number;
  startId?: string;
  onEvent: (event: DomainEvent, messageId: string) => Promise<void>;
  onError?: (error: unknown, messageId?: string) => void;
}

/**
 * Publishes a validated DomainEvent onto a Redis Stream using the canonical wire format.
 */
export async function publishEvent(
  redis: RedisStreamClient,
  stream: StreamName | string,
  event: DomainEvent,
): Promise<string> {
  const validated = DomainEventSchema.parse(event);
  const entryId = await redis.xadd(
    stream,
    "*",
    "eventId",
    validated.eventId,
    "type",
    validated.type,
    "schemaVersion",
    validated.schemaVersion,
    "occurredAt",
    validated.occurredAt,
    "payload",
    JSON.stringify(validated.payload),
  );

  if (!entryId) {
    throw new Error(`Failed to publish event ${validated.eventId} to stream ${stream}`);
  }

  return entryId;
}

/**
 * Ensures the consumer group exists on the target stream.
 */
export async function ensureConsumerGroup(
  redis: RedisStreamClient,
  stream: StreamName | string,
  group: string,
  startId = "0",
): Promise<void> {
  try {
    await redis.xgroup("CREATE", stream, group, startId, "MKSTREAM");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes("BUSYGROUP")) {
      throw err;
    }
  }
}

/**
 * Parses raw Redis Stream field-value array into a validated DomainEvent.
 */
export function parseStreamEntry(fields: string[]): DomainEvent {
  const record: Record<string, string> = {};
  for (let i = 0; i < fields.length; i += 2) {
    const key = fields[i];
    const value = fields[i + 1];
    if (key !== undefined && value !== undefined) {
      record[key] = value;
    }
  }

  if (!record.payload) {
    throw new Error("Missing payload field in Redis stream entry");
  }

  const parsedPayload: unknown = JSON.parse(record.payload);
  return DomainEventSchema.parse({
    eventId: record.eventId,
    type: record.type,
    schemaVersion: record.schemaVersion,
    occurredAt: record.occurredAt,
    payload: parsedPayload,
  });
}

/**
 * Polls a single batch of events from a Redis Stream consumer group, validates each
 * message against DomainEventSchema, invokes `onEvent`, and XACKs on success.
 */
export async function pollStreamEvents(
  redis: RedisStreamClient,
  options: SubscribeEventsOptions,
): Promise<number> {
  const count = options.count ?? 25;
  const blockMs = options.blockMs ?? 1000;

  const response = await redis.xreadgroup(
    "GROUP",
    options.group,
    options.consumer,
    "COUNT",
    count,
    "BLOCK",
    blockMs,
    "STREAMS",
    options.stream,
    ">",
  );

  if (!response) {
    return 0;
  }

  let processed = 0;
  for (const [, entries] of response) {
    for (const [messageId, fields] of entries) {
      try {
        const event = parseStreamEntry(fields);
        await options.onEvent(event, messageId);
        await redis.xack(options.stream, options.group, messageId);
        processed += 1;
      } catch (err) {
        if (options.onError) {
          options.onError(err, messageId);
        } else {
          throw err;
        }
      }
    }
  }

  return processed;
}

/**
 * Subscribes to a Redis Stream consumer group in a managed loop and returns an
 * unsubscribe/stop handle.
 */
export function subscribeEvents(
  redis: RedisStreamClient,
  options: SubscribeEventsOptions,
): { stop: () => Promise<void> } {
  let running = true;

  const loop = (async () => {
    await ensureConsumerGroup(redis, options.stream, options.group, options.startId ?? "0");
    while (running) {
      try {
        await pollStreamEvents(redis, options);
      } catch (err) {
        if (options.onError) {
          options.onError(err);
        }
      }
    }
  })();

  return {
    stop: async () => {
      running = false;
      await loop;
    },
  };
}
