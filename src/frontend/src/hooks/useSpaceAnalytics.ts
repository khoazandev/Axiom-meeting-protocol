'use client';

import { jiraApi, SpaceAnalyticsResponse } from '@/lib/api';
import { AsyncData, useAsyncData } from './useAsyncData';

export function useSpaceAnalytics(projectId: string, days = 30): AsyncData<SpaceAnalyticsResponse> {
  return useAsyncData(() => jiraApi.getSpaceAnalytics(projectId, days), [projectId, days]);
}
