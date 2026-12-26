import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import {
  ComplianceBlockedError,
  type TicketingService,
} from "./services/ticketing-service.js";

export function buildTicketingApp(service: TicketingService): FastifyInstance {
  const app = Fastify({ logger: false });

  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: "VALIDATION_ERROR",
        issues: err.issues,
      });
    }
    if (err instanceof ComplianceBlockedError) {
      return reply.status(403).send({
        error: "COMPLIANCE_BLOCKED",
        message: err.message,
        blockingReasons: err.blockingReasons,
      });
    }
    const message = err instanceof Error ? err.message : "Internal Server Error";
    if (message.includes("not found")) {
      return reply.status(404).send({ error: "NOT_FOUND", message });
    }
    return reply.status(400).send({ error: "BAD_REQUEST", message });
  });

  app.get("/health", async () => {
    return { status: "ok", service: "ticketing", schema: "ticketing" };
  });

  app.post("/shifts/start", async (request, reply) => {
    const result = await service.startShift(request.body);
    return reply.status(201).send(result);
  });

  app.post("/shifts/end", async (request, reply) => {
    const result = await service.endShift(request.body);
    return reply.status(200).send(result);
  });

  app.post("/sync/batch", async (request, reply) => {
    const result = await service.syncBatch(request.body);
    return reply.status(200).send(result);
  });

  app.post<{ Params: { id: string } }>(
    "/trips/:id/dispute",
    async (request, reply) => {
      const result = await service.openDispute(request.params.id, request.body);
      return reply.status(201).send(result);
    },
  );

  app.get<{ Params: { id: string } }>("/trips/:id", async (request, reply) => {
    const trip = await service.getTrip(request.params.id);
    if (!trip) {
      return reply.status(404).send({ error: "NOT_FOUND", message: "Trip not found" });
    }
    return reply.status(200).send(trip);
  });

  return app;
}
