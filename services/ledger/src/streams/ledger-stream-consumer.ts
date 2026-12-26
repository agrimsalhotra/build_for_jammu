import {
  STREAM_NAMES,
  ensureConsumerGroup,
  parseStreamEntry,
  type RedisStreamClient,
} from "@jammu/contracts";
import { DisputeResolvedEventSchema } from "../types.js";
import type { LedgerService } from "../services/ledger-service.js";

export function parseLedgerStreamMessage(fields: string[]): unknown {
  const record: Record<string, string> = {};
  for (let i = 0; i < fields.length; i += 2) {
    const key = fields[i];
    const value = fields[i + 1];
    if (key !== undefined && value !== undefined) {
      record[key] = value;
    }
  }
  if (record.type === "DisputeResolved" && record.payload) {
    return DisputeResolvedEventSchema.parse({
      eventId: record.eventId,
      type: record.type,
      schemaVersion: record.schemaVersion,
      occurredAt: record.occurredAt,
      payload: JSON.parse(record.payload),
    });
  }
  return parseStreamEntry(fields);
}

export async function startLedgerStreamConsumers(
  redis: RedisStreamClient,
  ledgerService: LedgerService,
  options?: {
    group?: string;
    consumer?: string;
    onError?: (err: unknown) => void;
  },
): Promise<{ stop: () => void }> {
  const group = options?.group ?? "ledger-core";
  const consumer = options?.consumer ?? `ledger-${process.pid}`;
  const streams = [
    STREAM_NAMES.TICKETING,
    STREAM_NAMES.LEDGER,
    STREAM_NAMES.OPS,
  ];
  let running = true;

  for (const stream of streams) {
    await ensureConsumerGroup(redis, stream, group, "0");
  }

  const pollStream = async (stream: string): Promise<void> => {
    while (running) {
      try {
        const response = await redis.xreadgroup(
          "GROUP",
          group,
          consumer,
          "COUNT",
          50,
          "BLOCK",
          1000,
          "STREAMS",
          stream,
          ">",
        );
        if (!response) continue;
        for (const [, entries] of response) {
          for (const [messageId, fields] of entries) {
            try {
              const event = parseLedgerStreamMessage(fields);
              await ledgerService.handleEvent(event);
              await redis.xack(stream, group, messageId);
            } catch (err) {
              options?.onError?.(err);
            }
          }
        }
      } catch (err) {
        if (running) {
          options?.onError?.(err);
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    }
  };

  for (const stream of streams) {
    void pollStream(stream);
  }

  return {
    stop: () => {
      running = false;
    },
  };
}
