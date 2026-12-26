import {useEffect, useState} from 'react';
import {apiFetch} from '../api/client';

export interface CompatibilityStatusData {
  schemaVersion: 1; enabled: boolean; checking: boolean; revision: string; code?: string;
  clients: {clientId: string; installed: boolean; version: string | null;
    features: {capabilityId: string; status: string; reason?: string; nextRetryAt?: string}[]}[];
}
export function useCompatibilityStatus() {
  const [status, setStatus] = useState<CompatibilityStatusData>();
  useEffect(() => {
    let current = true, pending = false;
    const update = async () => {
      if (pending) return;
      pending = true;
      try {
        const response = await apiFetch('/api/compatibility'), result = await response.json();
        if (current && response.ok && result.schemaVersion === 1 && typeof result.revision === 'string' && Array.isArray(result.clients)) setStatus(result);
      } catch {/* Other API panels retain their own connection errors. */}
      finally {pending = false;}
    };
    void update(); const timer = window.setInterval(() => void update(), 15000);
    return () => {current = false; window.clearInterval(timer);};
  }, []);
  return status;
}
