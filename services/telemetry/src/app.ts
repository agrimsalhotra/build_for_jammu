import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import { ZodError } from "zod";
import { CrewTelemetryPingSchema } from "./types.js";
import type { TelemetryService } from "./services/telemetry-service.js";
import type { CorridorFanoutHub } from "./realtime/corridor-fanout.js";

export interface TelemetryAppDeps {
  telemetryService: TelemetryService;
  fanoutHub: CorridorFanoutHub;
}

export async function buildTelemetryApp(
  deps: TelemetryAppDeps,
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(websocket);

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: "VALIDATION_ERROR",
        details: error.issues,
      });
    }
    const message = error instanceof Error ? error.message : "Internal error";
    if (message.startsWith("Unknown corridor:")) {
      return reply.status(404).send({ error: "CORRIDOR_NOT_FOUND", message });
    }
    return reply.status(500).send({ error: "INTERNAL_ERROR", message });
  });

  app.get("/health", async () => {
    return {
      status: "ok",
      service: "telemetry",
      port: Number(process.env.PORT ?? 4002),
      timestamp: new Date().toISOString(),
    };
  });

  app.post("/telemetry/ping", async (request, reply) => {
    const ping = CrewTelemetryPingSchema.parse(request.body);
    const result = await deps.telemetryService.ingestPing(ping);
    return reply.status(200).send({
      accepted: result.accepted,
      vehicleId: result.state.vehicleId,
      corridorId: result.state.corridorId,
      matchedStopId: result.state.lastPassedStopId,
      nextStopId: result.state.nextStopId,
      distanceAlongCorridorMeters: result.state.distanceAlongCorridorMeters,
      distanceToCorridorMeters: result.state.distanceToCorridorMeters,
      status: result.state.status,
      occupancyScore: result.occupancyScore,
      occupancyBadge: result.occupancyBadge,
    });
  });

  app.get<{ Params: { corridorId: string } }>(
    "/corridors/:corridorId/live",
    async (request, reply) => {
      const { corridorId } = request.params;
      const live = await deps.telemetryService.getCorridorLive(corridorId);
      return reply.status(200).send(live);
    },
  );

  app.get(
    "/ws/crew-telemetry",
    { websocket: true },
    (socket) => {
      socket.on("message", async (raw: Buffer | ArrayBuffer | Buffer[]) => {
        try {
          const text = raw.toString();
          const parsed = CrewTelemetryPingSchema.parse(JSON.parse(text));
          const result = await deps.telemetryService.ingestPing(parsed);
          socket.send(
            JSON.stringify({
              type: "PING_ACK",
              vehicleId: result.state.vehicleId,
              distanceAlongCorridorMeters:
                result.state.distanceAlongCorridorMeters,
              lastPassedStopId: result.state.lastPassedStopId,
              nextStopId: result.state.nextStopId,
            }),
          );
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Invalid telemetry ping";
          socket.send(JSON.stringify({ type: "PING_ERROR", message }));
        }
      });
    },
  );

  app.get<{ Params: { corridorId: string } }>(
    "/ws/corridors/:corridorId",
    { websocket: true },
    async (socket, request) => {
      const { corridorId } = request.params;
      await deps.fanoutHub.addSubscriber(corridorId, socket);

      try {
        const snapshot = await deps.telemetryService.getCorridorLive(corridorId);
        socket.send(
          JSON.stringify({
            type: "CORRIDOR_SNAPSHOT",
            ...snapshot,
          }),
        );
      } catch {
        // Ignore snapshot errors on unknown corridors; client still receives pubsub or closes
      }

      socket.on("close", () => {
        void deps.fanoutHub.removeSubscriber(corridorId, socket);
      });
    },
  );

  return app;
}
