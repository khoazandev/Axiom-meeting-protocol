'use client';

import React from 'react';
import { Department, OrgMemberDetail } from '@/lib/api';
import { SpaceWorkspaceHub } from '@/components/jira/space/SpaceWorkspaceHub';

interface OwnerJiraWorkspaceTabProps {
  orgId: string;
  departments: Department[];
  members: OrgMemberDetail[];
  onNotify: (msg: string) => void;
  onRefresh?: () => void;
}

export function OwnerJiraWorkspaceTab({
  orgId,
  departments,
  members,
  onNotify,
  onRefresh,
}: OwnerJiraWorkspaceTabProps) {
  return (
    <SpaceWorkspaceHub
      orgId={orgId}
      preloadedDepartments={departments}
      preloadedMembers={members}
      onNotify={onNotify}
      onRefreshExternal={onRefresh}
    />
  );
}
