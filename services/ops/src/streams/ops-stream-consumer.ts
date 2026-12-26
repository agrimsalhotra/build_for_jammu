import {
  STREAM_NAMES,
  ensureConsumerGroup,
  parseStreamEntry,
  type RedisStreamClient,
} from "@jammu/contracts";
import type { OpsService } from "../services/ops-service.js";

export async function startOpsStreamConsumers(
  redis: RedisStreamClient,
  opsService: OpsService,
  options?: {
    group?: string;
    consumer?: string;
    onError?: (err: unknown) => void;
  },
): Promise<{ stop: () => void }> {
  const group = options?.group ?? "ops-projections";
  const consumer = options?.consumer ?? `ops-${process.pid}`;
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
          for (const [entryId, fields] of entries) {
            try {
              const event = parseStreamEntry(fields);
              await opsService.handleDomainEvent(event);
              await redis.xack(stream, group, entryId);
            } catch (err) {
              options?.onError?.(err);
            }
          }
        }
      } catch (err) {
        if (!running) break;
        options?.onError?.(err);
        await new Promise((r) => setTimeout(r, 250));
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
