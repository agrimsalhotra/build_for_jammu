import type { Redis } from "ioredis";

export interface FanoutSocket {
  readyState: number;
  send(data: string): void;
}

export interface PubSubPublisher {
  publish(channel: string, message: string): Promise<number>;
}

export interface PubSubSubscriber {
  subscribe(channel: string): Promise<unknown>;
  unsubscribe(channel: string): Promise<unknown>;
  on(event: "message", listener: (channel: string, message: string) => void): unknown;
}

export function corridorPubSubChannel(corridorId: string): string {
  return `corridor:${corridorId}:live`;
}

export class InMemoryPubSubBroker implements PubSubPublisher, PubSubSubscriber {
  private readonly listeners = new Set<
    (channel: string, message: string) => void
  >();
  private readonly subscribedChannels = new Set<string>();

  async subscribe(channel: string): Promise<void> {
    this.subscribedChannels.add(channel);
  }

  async unsubscribe(channel: string): Promise<void> {
    this.subscribedChannels.delete(channel);
  }

  on(
    _event: "message",
    listener: (channel: string, message: string) => void,
  ): void {
    this.listeners.add(listener);
  }

  async publish(channel: string, message: string): Promise<number> {
    if (!this.subscribedChannels.has(channel)) {
      return 0;
    }
    for (const listener of this.listeners) {
      listener(channel, message);
    }
    return this.listeners.size;
  }
}

export class CorridorFanoutHub {
  private readonly corridorSockets = new Map<string, Set<FanoutSocket>>();
  private readonly subscribedChannels = new Set<string>();

  constructor(
    private readonly publisher: PubSubPublisher,
    private readonly subscriber: PubSubSubscriber,
  ) {
    this.subscriber.on("message", (channel, message) => {
      this.broadcastChannelMessage(channel, message);
    });
  }

  static fromRedis(redisPub: Redis, redisSub: Redis): CorridorFanoutHub {
    return new CorridorFanoutHub(redisPub, redisSub);
  }

  private broadcastChannelMessage(channel: string, message: string): void {
    const match = /^corridor:(.+):live$/.exec(channel);
    if (!match) return;
    const corridorId = match[1]!;
    const sockets = this.corridorSockets.get(corridorId);
    if (!sockets) return;

    for (const ws of sockets) {
      if (ws.readyState === 1) {
        ws.send(message);
      }
    }
  }

  async addSubscriber(corridorId: string, socket: FanoutSocket): Promise<void> {
    let set = this.corridorSockets.get(corridorId);
    if (!set) {
      set = new Set();
      this.corridorSockets.set(corridorId, set);
    }
    set.add(socket);

    const channel = corridorPubSubChannel(corridorId);
    if (!this.subscribedChannels.has(channel)) {
      this.subscribedChannels.add(channel);
      await this.subscriber.subscribe(channel);
    }
  }

  async removeSubscriber(
    corridorId: string,
    socket: FanoutSocket,
  ): Promise<void> {
    const set = this.corridorSockets.get(corridorId);
    if (!set) return;
    set.delete(socket);
    if (set.size === 0) {
      this.corridorSockets.delete(corridorId);
      const channel = corridorPubSubChannel(corridorId);
      if (this.subscribedChannels.has(channel)) {
        this.subscribedChannels.delete(channel);
        await this.subscriber.unsubscribe(channel);
      }
    }
  }

  async publishCorridorUpdate(
    corridorId: string,
    payload: unknown,
  ): Promise<void> {
    const channel = corridorPubSubChannel(corridorId);
    await this.publisher.publish(channel, JSON.stringify(payload));
  }

  getActiveSubscriberCount(corridorId: string): number {
    return this.corridorSockets.get(corridorId)?.size ?? 0;
  }
}
