import { useUnifiedSweepStream } from '@shared/hooks/useUnifiedSweepStream';
import { createLiveStream } from '../liveStream';
import { API_URL } from '../../apiConfig';
import { getToken } from '../auth';
import {
  streamUrl, fallbackStreamUrl, getHealth, getScrapeJobs, getScrapeJobStatus,
  getVendors, startAuto, stopAllScrapes, setActiveStreamSessionId, getActiveStreamSessionId, bindSseSession
} from '../api';

export function useSweepStream({ onVendorReceived, onActivePoint, onSweepFinished, isMaster = false } = {}) {
  return useUnifiedSweepStream({
    isMaster,
    apiUrl: API_URL,
    getToken,
    createLiveStream,
    streamUrl,
    fallbackStreamUrl,
    getHealth,
    getScrapeJobs,
    getJobStatus: getScrapeJobStatus,
    getVendors,
    startFallbackSweep: startAuto,
    stopFallbackSweep: stopAllScrapes,
    setActiveStreamSessionId,
    getActiveStreamSessionId,
    bindSseSession,
    onVendorReceived,
    onActivePoint,
    onSweepFinished
  });
}
