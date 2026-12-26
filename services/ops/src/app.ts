import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import { ZodError } from "zod";
import {
  buildGtfsStaticZip,
  fetchGtfsRtVehiclePositions,
} from "./gtfs/gtfs-exporter.js";
import type { OpsService } from "./services/ops-service.js";
import {
  PatchVehicleComplianceSchema,
  ResolveDisputeRequestSchema,
  UpsertVehicleComplianceSchema,
} from "./types.js";

export interface BuildOpsAppOptions {
  opsService: OpsService;
  telemetryUrl?: string;
  fetchImpl?: typeof fetch;
}

export async function buildOpsApp(
  options: BuildOpsAppOptions,
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });

  const { opsService } = options;
  const telemetryUrl = options.telemetryUrl ?? "http://localhost:4002";

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: "ValidationError",
        details: error.flatten(),
      });
    }
    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : 500;
    return reply.status(statusCode).send({
      error: error instanceof Error ? error.message : "InternalServerError",
    });
  });

  app.get("/health", async () => ({
    status: "ok",
    service: "ops",
    timestamp: new Date().toISOString(),
  }));

  app.get("/corridors", async () => {
    return opsService.getCorridorCatalog();
  });

  app.get("/shifts/summaries", async (request) => {
    const query = request.query as { corridorId?: string };
    const summaries = await opsService.listShiftSummaries(query.corridorId);
    return { summaries };
  });

  app.get("/corridors/demand", async (request) => {
    const query = request.query as { corridorId?: string };
    const demand = await opsService.listCorridorDemand(query.corridorId);
    return { demand };
  });

  app.get("/compliance/vehicles", async () => {
    const vehicles = await opsService.listVehicleCompliance();
    return { vehicles };
  });

  app.get("/compliance/vehicles/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const record = await opsService.getVehicleCompliance(id);
    if (!record) {
      return reply.status(404).send({ error: "Vehicle compliance not found" });
    }
    return record;
  });

  app.post("/compliance/vehicles/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = UpsertVehicleComplianceSchema.parse(request.body);
    const saved = await opsService.upsertVehicleCompliance(id, input);
    return reply.status(201).send(saved);
  });

  app.patch("/compliance/vehicles/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = PatchVehicleComplianceSchema.parse(request.body);
    const updated = await opsService.patchVehicleCompliance(id, input);
    if (!updated) {
      return reply.status(404).send({ error: "Vehicle compliance not found" });
    }
    return updated;
  });

  app.get("/compliance/check/:vehicleId", async (request) => {
    const { vehicleId } = request.params as { vehicleId: string };
    const query = request.query as { asOf?: string };
    const asOf = query.asOf ? new Date(query.asOf) : new Date();
    return opsService.checkVehicleCompliance(vehicleId, asOf);
  });

  app.get("/disputes", async (request) => {
    const query = request.query as {
      status?: "OPEN" | "APPROVED" | "REJECTED";
    };
    const disputes = await opsService.listDisputes(query.status);
    return { disputes };
  });

  app.post("/disputes/:id/resolve", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = ResolveDisputeRequestSchema.parse(request.body);
    const result = await opsService.resolveDispute(id, input);
    if (!result) {
      return reply.status(404).send({ error: "Dispute not found" });
    }
    return result;
  });

  app.get("/gtfs/static.zip", async (_request, reply) => {
    const zip = buildGtfsStaticZip();
    return reply
      .header("Content-Type", "application/zip")
      .header(
        "Content-Disposition",
        'attachment; filename="jammu-matador-gtfs-static.zip"',
      )
      .send(zip);
  });

  app.get("/gtfs/rt/vehicle-positions", async () => {
    return fetchGtfsRtVehiclePositions(telemetryUrl, options.fetchImpl);
  });

  return app;
}
