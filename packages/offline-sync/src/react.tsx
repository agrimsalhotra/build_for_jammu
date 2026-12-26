import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { getDefaultSyncClient, type OfflineSyncClient } from "./outbox.js";
import type { FlushQueueOptions, FlushQueueResult, SyncStatusSnapshot } from "./types.js";

export interface UseSyncStatusResult extends SyncStatusSnapshot {
  syncNow: () => Promise<FlushQueueResult | null>;
}

interface SyncContextValue {
  client: OfflineSyncClient;
  syncEndpointUrl?: string;
  authToken?: string;
  flushOptions?: FlushQueueOptions;
}

const SyncContext = createContext<SyncContextValue | null>(null);

export interface SyncProviderProps {
  client?: OfflineSyncClient;
  syncEndpointUrl?: string;
  authToken?: string;
  flushOptions?: FlushQueueOptions;
  children: React.ReactNode;
}

export function SyncProvider({
  client,
  syncEndpointUrl,
  authToken,
  flushOptions,
  children,
}: SyncProviderProps) {
  const activeClient = client ?? getDefaultSyncClient();

  useEffect(() => {
    void activeClient.init();
  }, [activeClient]);

  return React.createElement(
    SyncContext.Provider,
    { value: { client: activeClient, syncEndpointUrl, authToken, flushOptions } },
    children,
  );
}

export interface UseSyncStatusOptions {
  client?: OfflineSyncClient;
  syncEndpointUrl?: string;
  authToken?: string;
  flushOptions?: FlushQueueOptions;
}

export function useSyncStatus(options: UseSyncStatusOptions = {}): UseSyncStatusResult {
  const ctx = useContext(SyncContext);
  const client = options.client ?? ctx?.client ?? getDefaultSyncClient();
  const syncEndpointUrl = options.syncEndpointUrl ?? ctx?.syncEndpointUrl;
  const authToken = options.authToken ?? ctx?.authToken ?? "";
  const flushOptions = options.flushOptions ?? ctx?.flushOptions;

  const [snapshot, setSnapshot] = useState<SyncStatusSnapshot>(() =>
    client.getStatusSnapshot(),
  );

  useEffect(() => {
    const unsubscribe = client.subscribe(setSnapshot);

    const handleOnline = () => client.setOnline(true);
    const handleOffline = () => client.setOnline(false);

    const maybeWindow =
      typeof globalThis !== "undefined" && "addEventListener" in globalThis
        ? (globalThis as unknown as {
            addEventListener: (name: string, fn: () => void) => void;
            removeEventListener: (name: string, fn: () => void) => void;
          })
        : null;

    if (maybeWindow) {
      maybeWindow.addEventListener("online", handleOnline);
      maybeWindow.addEventListener("offline", handleOffline);
    }

    return () => {
      unsubscribe();
      if (maybeWindow) {
        maybeWindow.removeEventListener("online", handleOnline);
        maybeWindow.removeEventListener("offline", handleOffline);
      }
    };
  }, [client]);

  const syncNow = useCallback(async (): Promise<FlushQueueResult | null> => {
    if (!syncEndpointUrl) {
      return null;
    }
    return client.flushQueue(syncEndpointUrl, authToken, flushOptions);
  }, [client, syncEndpointUrl, authToken, flushOptions]);

  return {
    ...snapshot,
    syncNow,
  };
}
