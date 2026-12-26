import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";

export interface FallbackJobData {
  tripId: string;
  shiftId: string;
  reason: "TIMEOUT" | "SHIFT_ENDED" | "NO_ALIGHT_SCAN";
}

export interface FallbackScheduler {
  scheduleFallbackTimeout(
    tripId: string,
    shiftId: string,
    delayMs: number,
  ): Promise<string>;
  cancelFallbackTimeout(jobId: string): Promise<void>;
  close(): Promise<void>;
}

export class BullMqFallbackScheduler implements FallbackScheduler {
  private readonly queue: Queue<FallbackJobData>;
  private readonly worker: Worker<FallbackJobData> | null = null;

  constructor(
    connection: ConnectionOptions,
    onTimeout: (data: FallbackJobData) => Promise<void>,
    options?: { queueName?: string; startWorker?: boolean },
  ) {
    const queueName = options?.queueName ?? "ticketing-trip-fallback";
    this.queue = new Queue<FallbackJobData>(queueName, { connection });

    if (options?.startWorker !== false) {
      this.worker = new Worker<FallbackJobData>(
        queueName,
        async (job: Job<FallbackJobData>) => {
          await onTimeout(job.data);
        },
        { connection },
      );
    }
  }

  async scheduleFallbackTimeout(
    tripId: string,
    shiftId: string,
    delayMs: number,
  ): Promise<string> {
    const jobId = `fallback-${tripId}`;
    const job = await this.queue.add(
      "trip-fallback-timeout",
      { tripId, shiftId, reason: "TIMEOUT" },
      {
        jobId,
        delay: delayMs,
        removeOnComplete: true,
        removeOnFail: 100,
      },
    );
    return job.id ?? jobId;
  }

  async cancelFallbackTimeout(jobId: string): Promise<void> {
    const job = await this.queue.getJob(jobId);
    if (job) {
      await job.remove();
    }
  }

  async close(): Promise<void> {
    if (this.worker) {
      await this.worker.close();
    }
    await this.queue.close();
  }
}

export class InMemoryFallbackScheduler implements FallbackScheduler {
  public readonly scheduledJobs = new Map<string, FallbackJobData & { delayMs: number }>();
  public readonly cancelledJobIds: string[] = [];
  private handler: ((data: FallbackJobData) => Promise<void>) | null = null;

  setHandler(handler: (data: FallbackJobData) => Promise<void>): void {
    this.handler = handler;
  }

  async scheduleFallbackTimeout(
    tripId: string,
    shiftId: string,
    delayMs: number,
  ): Promise<string> {
    const jobId = `fallback-${tripId}`;
    this.scheduledJobs.set(jobId, { tripId, shiftId, reason: "TIMEOUT", delayMs });
    return jobId;
  }

  async cancelFallbackTimeout(jobId: string): Promise<void> {
    if (this.scheduledJobs.delete(jobId)) {
      this.cancelledJobIds.push(jobId);
    }
  }

  async triggerJob(jobId: string): Promise<void> {
    const job = this.scheduledJobs.get(jobId);
    if (!job || !this.handler) return;
    this.scheduledJobs.delete(jobId);
    await this.handler({
      tripId: job.tripId,
      shiftId: job.shiftId,
      reason: job.reason,
    });
  }

  async close(): Promise<void> {
    this.scheduledJobs.clear();
  }
}
