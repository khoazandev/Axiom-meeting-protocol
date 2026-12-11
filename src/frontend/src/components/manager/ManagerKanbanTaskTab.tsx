'use client';

import React from 'react';
import { SpaceWorkspaceHub } from '@/components/jira/space/SpaceWorkspaceHub';

interface ManagerKanbanTaskTabProps {
  onNotify: (msg: string) => void;
}

export function ManagerKanbanTaskTab({ onNotify }: ManagerKanbanTaskTabProps) {
  return <SpaceWorkspaceHub onNotify={onNotify} />;
}
