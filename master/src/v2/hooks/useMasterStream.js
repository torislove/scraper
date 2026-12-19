/**
 * master/src/v2/hooks/useMasterStream.js
 * Thin Master Fleet wrapper around the unified Client User-RAM + SSE stream hook.
 */

import { useUnifiedSweepStream } from '@shared/hooks/useUnifiedSweepStream';
import { createLiveStream } from '../liveStream';
import { API_URL } from '../../apiConfig';
import { getToken } from '../auth';
import {
  streamUrl, fallbackStreamUrl, getHealth, getScrapeJobs, getVendors,
  setActiveStreamSessionId, getActiveStreamSessionId, bindSseSession
} from '../api';
import { getMasterJobStatus, startMasterSweepApi, stopMasterSweepApi } from '../apiMaster';

export function useMasterStream({ onVendorReceived, onActivePoint, onSweepFinished } = {}) {
  return useUnifiedSweepStream({
    isMaster: true,
    apiUrl: API_URL,
    getToken,
    createLiveStream,
    streamUrl,
    fallbackStreamUrl,
    getHealth,
    getScrapeJobs,
    getJobStatus: getMasterJobStatus,
    getVendors,
    startFallbackSweep: startMasterSweepApi,
    stopFallbackSweep: stopMasterSweepApi,
    setActiveStreamSessionId,
    getActiveStreamSessionId,
    bindSseSession,
    onVendorReceived,
    onActivePoint,
    onSweepFinished
  });
}
