import { Queue, Worker, type ConnectionOptions } from "bullmq";
import type { LedgerService } from "../services/ledger-service.js";
import type { RunSettlementRequest } from "../types.js";

const QUEUE_NAME = "ledger-nightly-settlement";

export class BullMqSettlementScheduler {
  private readonly queue: Queue<RunSettlementRequest>;
  private readonly worker: Worker<RunSettlementRequest>;

  constructor(connection: ConnectionOptions, ledgerService: LedgerService) {
    this.queue = new Queue<RunSettlementRequest>(QUEUE_NAME, { connection });
    this.worker = new Worker<RunSettlementRequest>(
      QUEUE_NAME,
      async (job) => {
        return ledgerService.runShiftSettlement(job.data);
      },
      { connection },
    );
  }

  async enqueueShiftSettlement(req: RunSettlementRequest): Promise<void> {
    await this.queue.add(`settle-${req.shiftId}`, req, {
      jobId: req.idempotencyKey,
      removeOnComplete: true,
    });
  }

  async close(): Promise<void> {
    await this.worker.close();
    await this.queue.close();
  }
}
