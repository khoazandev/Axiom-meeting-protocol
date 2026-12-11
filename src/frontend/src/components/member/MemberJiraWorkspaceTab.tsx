'use client';

import React from 'react';
import { SpaceWorkspaceHub } from '@/components/jira/space/SpaceWorkspaceHub';
import type { SpaceSubTabKey } from '@/components/jira/space/spaceConstants';

interface MemberJiraWorkspaceTabProps {
  onNotify: (msg: string) => void;
  initialSubTab?: SpaceSubTabKey;
}

export function MemberJiraWorkspaceTab({ onNotify, initialSubTab }: MemberJiraWorkspaceTabProps) {
  return <SpaceWorkspaceHub onNotify={onNotify} initialSubTab={initialSubTab} />;
}
