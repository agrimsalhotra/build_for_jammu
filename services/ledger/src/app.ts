import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { RunSettlementRequestSchema, TopupWalletRequestSchema } from "./types.js";
import type { LedgerService } from "./services/ledger-service.js";

export interface LedgerAppDeps {
  ledgerService: LedgerService;
}

export async function buildLedgerApp(
  deps: LedgerAppDeps,
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: "VALIDATION_ERROR",
        details: error.issues,
      });
    }
    const message = error instanceof Error ? error.message : "Internal error";
    if (message === "INVALID_UPI_WEBHOOK_SIGNATURE") {
      return reply.status(401).send({ error: message });
    }
    if (message.startsWith("Hold not found:") || message.startsWith("Trip escrow not found")) {
      return reply.status(404).send({ error: "NOT_FOUND", message });
    }
    return reply.status(500).send({ error: "INTERNAL_ERROR", message });
  });

  app.get("/health", async () => {
    return {
      status: "ok",
      service: "ledger",
      port: Number(process.env.PORT ?? 4003),
      timestamp: new Date().toISOString(),
    };
  });

  app.post<{ Params: { riderId: string } }>(
    "/wallets/:riderId/topup",
    async (request, reply) => {
      const { riderId } = request.params;
      const body = TopupWalletRequestSchema.parse(request.body);
      const result = await deps.ledgerService.topupWallet(riderId, body);
      return reply.status(200).send({
        riderId,
        ...result,
      });
    },
  );

  app.get<{ Params: { riderId: string } }>(
    "/wallets/:riderId/balance",
    async (request, reply) => {
      const { riderId } = request.params;
      const balance = await deps.ledgerService.getWalletBalance(riderId);
      return reply.status(200).send(balance);
    },
  );

  app.post("/settlements/run", async (request, reply) => {
    const body = RunSettlementRequestSchema.parse(request.body);
    const result = await deps.ledgerService.runShiftSettlement(body);
    return reply.status(200).send(result);
  });

  app.get<{ Params: { ownerId: string } }>(
    "/settlements/owner/:ownerId",
    async (request, reply) => {
      const { ownerId } = request.params;
      const statement =
        await deps.ledgerService.getOwnerSettlementStatement(ownerId);
      return reply.status(200).send(statement);
    },
  );

  app.get("/ledger/invariant", async () => {
    return deps.ledgerService.getInvariantReport();
  });

  return app;
}
