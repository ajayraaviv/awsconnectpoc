export type HealthResponse = {
  status: string;
  service: string;
  timestamp: string;
};

export type ConnectConfig = {
  ccpUrl: string;
  loginPopup: boolean;
  region: string;
  softphone: boolean;
  availableStatusName: string;
  outboundVoiceEnabled?: boolean;
  realtimeEventsEnabled?: boolean;
  realtimeEventsPath?: string;
};

export type AgentIdentity = {
  agentArn: string | null;
  agentId: string | null;
};

export type CaseSummary = {
  caseId: string;
  title: string;
  status: 'open' | 'pending' | 'closed';
  conferenceEnabled: boolean;
  assignedToRequester: boolean;
};

export type CaseParticipant = {
  id: string;
  name: string;
  role: string;
  phoneNumber: string;
  bridgeAnchor?: boolean;
};

export type CaseDetailResponse = {
  caseId: string;
  title: string;
  status: 'open' | 'pending' | 'closed';
  conferenceEnabled: boolean;
  assignedAgentIds: string[];
  requesterId: string;
  requesterAssigned: boolean;
  adminOverride: boolean;
  roster: CaseParticipant[];
};
