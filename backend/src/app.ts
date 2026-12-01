import cors from 'cors';
import express from 'express';
import {
  ConnectClient,
  GetCurrentUserDataCommand,
  ListAgentStatusesCommand,
  PutUserStatusCommand,
  ResumeContactRecordingCommand,
  StartOutboundVoiceContactCommand,
  StartContactRecordingCommand,
  StopContactRecordingCommand,
  SuspendContactRecordingCommand,
} from '@aws-sdk/client-connect';

type RealtimeEventEnvelope = {
  type: string;
  timestamp: string;
  payload: Record<string, unknown>;
};

type CaseParticipant = {
  id: string;
  name: string;
  role: string;
  phoneNumber: string;
  bridgeAnchor?: boolean;
};

type CaseRecord = {
  caseId: string;
  title: string;
  status: 'open' | 'pending' | 'closed';
  conferenceEnabled: boolean;
  assignedAgentIds: string[];
  roster: CaseParticipant[];
};

const caseRecords: CaseRecord[] = [
  {
    caseId: 'CASE-1001',
    title: 'Customer escalation - billing dispute',
    status: 'open',
    conferenceEnabled: true,
    assignedAgentIds: ['agent-ajay', 'agent-ops-1'],
    roster: [
      { id: 'p1', name: 'Ava Reynolds', role: 'Customer', phoneNumber: '+15551230001', bridgeAnchor: true },
      { id: 'p2', name: 'Liam Carter', role: 'Finance Analyst', phoneNumber: '+15551230002' },
      { id: 'p3', name: 'Mia Johnson', role: 'Account Manager', phoneNumber: '+15551230004' }
    ]
  },
  {
    caseId: 'CASE-1002',
    title: 'Service outage callback follow-up',
    status: 'pending',
    conferenceEnabled: true,
    assignedAgentIds: ['agent-ajay'],
    roster: [
      { id: 'p4', name: 'Noah Patel', role: 'Customer', phoneNumber: '+15551230003', bridgeAnchor: true },
      { id: 'p5', name: 'Sophia Lee', role: 'Support Engineer', phoneNumber: '+15551230005' }
    ]
  },
  {
    caseId: 'CASE-2001',
    title: 'Closed resolution review',
    status: 'closed',
    conferenceEnabled: false,
    assignedAgentIds: ['agent-ops-1'],
    roster: [{ id: 'p6', name: 'Ethan Brooks', role: 'Customer', phoneNumber: '+15551230006', bridgeAnchor: true }]
  }
];

function envBoolean(value: string | undefined, fallback: boolean) {
  if (value === undefined) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

function hasAdminOverride(request: express.Request) {
  const adminOverride = String(request.query.adminOverride ?? 'false').toLowerCase() === 'true';

  if (!adminOverride) {
    return false;
  }

  const configuredToken = process.env.ADMIN_OVERRIDE_TOKEN ?? '';
  if (!configuredToken) {
    return true;
  }

  const providedToken = String(request.query.adminToken ?? '');
  return providedToken === configuredToken;
}

function getRequesterId(request: express.Request) {
  return String(request.query.requesterId ?? '').trim();
}

type RecordingAction = 'start' | 'pause' | 'resume' | 'stop';
type CaseInteractionAction = 'start-call' | 'add-participant';

type ConnectRuntimeConfig = {
  instanceId: string;
  region: string;
};

type OutboundVoiceRuntimeConfig = {
  contactFlowId: string;
  sourcePhoneNumber?: string;
  queueId?: string;
};

function isRecordingAction(value: string): value is RecordingAction {
  return value === 'start' || value === 'pause' || value === 'resume' || value === 'stop';
}

function isCaseInteractionAction(value: string): value is CaseInteractionAction {
  return value === 'start-call' || value === 'add-participant';
}

function getConnectRuntimeConfig() {
  const instanceId = String(process.env.CONNECT_INSTANCE_ID ?? '').trim();
  const region = String(process.env.CONNECT_REGION ?? '').trim();

  if (!instanceId || !region) {
    return null;
  }

  return {
    instanceId,
    region
  } satisfies ConnectRuntimeConfig;
}

function getOutboundVoiceRuntimeConfig() {
  const contactFlowId = String(process.env.CONNECT_OUTBOUND_CONTACT_FLOW_ID ?? '').trim();
  const sourcePhoneNumber = String(process.env.CONNECT_OUTBOUND_SOURCE_PHONE_NUMBER ?? '').trim();
  const queueId = String(process.env.CONNECT_OUTBOUND_QUEUE_ID ?? '').trim();

  if (!contactFlowId) {
    return null;
  }

  return {
    contactFlowId,
    sourcePhoneNumber: sourcePhoneNumber || undefined,
    queueId: queueId || undefined
  } satisfies OutboundVoiceRuntimeConfig;
}

function getRealtimeEventsPath() {
  const configuredPath = String(process.env.REALTIME_EVENTS_PATH ?? '/realtime/stream').trim();
  if (!configuredPath) {
    return '/realtime/stream';
  }

  return configuredPath.startsWith('/') ? configuredPath : `/${configuredPath}`;
}

function getAgentIdFromInput(agentId: string, agentArn: string) {
  if (agentId.trim()) {
    return agentId.trim();
  }

  const normalizedArn = agentArn.trim();
  if (!normalizedArn) {
    return '';
  }

  const marker = '/agent/';
  const markerIndex = normalizedArn.lastIndexOf(marker);
  if (markerIndex >= 0) {
    return normalizedArn.slice(markerIndex + marker.length).trim();
  }

  const slashIndex = normalizedArn.lastIndexOf('/');
  if (slashIndex >= 0) {
    return normalizedArn.slice(slashIndex + 1).trim();
  }

  return normalizedArn;
}

function getInstanceIdFromAgentArn(agentArn: string) {
  const normalizedArn = agentArn.trim();
  if (!normalizedArn) {
    return null;
  }

  const marker = '/instance/';
  const markerIndex = normalizedArn.indexOf(marker);
  if (markerIndex < 0) {
    return null;
  }

  const fromMarker = normalizedArn.slice(markerIndex + marker.length);
  const slashIndex = fromMarker.indexOf('/');
  if (slashIndex < 0) {
    return fromMarker.trim() || null;
  }

  return fromMarker.slice(0, slashIndex).trim() || null;
}

async function resolveAvailableStatusId(options: {
  connectClient: ConnectClient;
  instanceId: string;
  preferredStatusName: string;
}) {
  const { connectClient, instanceId, preferredStatusName } = options;
  const normalizedPreferredName = preferredStatusName.trim().toLowerCase();

  let nextToken: string | undefined;
  let fallbackRoutableStatusId: string | null = null;

  do {
    const output = await connectClient.send(
      new ListAgentStatusesCommand({
        InstanceId: instanceId,
        AgentStatusTypes: ['ROUTABLE'],
        NextToken: nextToken,
        MaxResults: 100
      })
    );

    const statuses = output.AgentStatusSummaryList ?? [];
    for (const status of statuses) {
      const statusId = status.Id?.trim();
      const statusName = status.Name?.trim().toLowerCase();
      if (!statusId) {
        continue;
      }

      if (!fallbackRoutableStatusId) {
        fallbackRoutableStatusId = statusId;
      }

      if (normalizedPreferredName && statusName === normalizedPreferredName) {
        return {
          statusId,
          statusName: status.Name ?? preferredStatusName
        };
      }
    }

    nextToken = output.NextToken;
  } while (nextToken);

  if (fallbackRoutableStatusId) {
    return {
      statusId: fallbackRoutableStatusId,
      statusName: preferredStatusName
    };
  }

  throw new Error('No routable agent status found in instance. Configure at least one routable status.');
}

async function runAwsConnectRecordingAction(options: {
  action: RecordingAction;
  region: string;
  instanceId: string;
  contactId: string;
  initialContactId: string;
  contactRecordingType: 'AGENT' | 'IVR' | 'SCREEN';
}) {
  const { action, region, instanceId, contactId, initialContactId, contactRecordingType } = options;

  const connectClient = new ConnectClient({ region });

  if (action === 'start') {
    await connectClient.send(
      new StartContactRecordingCommand({
        InstanceId: instanceId,
        ContactId: contactId,
        InitialContactId: initialContactId,
        VoiceRecordingConfiguration: {
          VoiceRecordingTrack: 'ALL'
        }
      })
    );
    return;
  }

  if (action === 'pause') {
    await connectClient.send(
      new SuspendContactRecordingCommand({
        InstanceId: instanceId,
        ContactId: contactId,
        InitialContactId: initialContactId,
        ContactRecordingType: contactRecordingType
      })
    );
    return;
  }

  if (action === 'resume') {
    await connectClient.send(
      new ResumeContactRecordingCommand({
        InstanceId: instanceId,
        ContactId: contactId,
        InitialContactId: initialContactId,
        ContactRecordingType: contactRecordingType
      })
    );
    return;
  }

  await connectClient.send(
    new StopContactRecordingCommand({
      InstanceId: instanceId,
      ContactId: contactId,
      InitialContactId: initialContactId,
      ContactRecordingType: contactRecordingType
    })
  );
}

async function getCurrentAgentStatus(options: {
  region: string;
  instanceId: string;
  agentFilterValue: string;
}) {
  const { region, instanceId, agentFilterValue } = options;
  const connectClient = new ConnectClient({ region });

  const output = await connectClient.send(
    new GetCurrentUserDataCommand({
      InstanceId: instanceId,
      Filters: {
        Agents: [agentFilterValue]
      },
      MaxResults: 1
    })
  );

  const firstUser = output.UserDataList?.[0];
  const statusName = firstUser?.Status?.StatusName?.trim() || null;

  return {
    statusName,
    matchedFilter: agentFilterValue,
    matchedUser: Boolean(firstUser)
  };
}

export function createApp() {
  const app = express();
  const realtimeEventsEnabled = envBoolean(process.env.REALTIME_EVENTS_ENABLED, false);
  const realtimeEventsPath = getRealtimeEventsPath();
  const realtimeClients = new Set<express.Response>();

  const emitRealtimeEvent = (event: RealtimeEventEnvelope) => {
    if (!realtimeEventsEnabled || realtimeClients.size === 0) {
      return;
    }

    const serialized = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const client of realtimeClients) {
      client.write(serialized);
    }
  };

  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (_request, response) => {
    response.json({
      status: 'ok',
      service: 'backend',
      timestamp: new Date().toISOString()
    });
  });

  app.get('/api/connect/config', (_request, response) => {
    const outboundVoiceConfig = getOutboundVoiceRuntimeConfig();

    response.json({
      ccpUrl: process.env.CONNECT_CCP_URL ?? '',
      loginPopup: envBoolean(process.env.CONNECT_LOGIN_POPUP, true),
      region: process.env.CONNECT_REGION ?? '',
      softphone: envBoolean(process.env.CONNECT_SOFTPHONE, true),
      availableStatusName: String(process.env.CONNECT_AVAILABLE_STATUS_NAME ?? 'Available').trim() || 'Available',
      outboundVoiceEnabled: Boolean(outboundVoiceConfig),
      realtimeEventsEnabled,
      realtimeEventsPath
    });
  });

  app.get(`/api${realtimeEventsPath}`, (request, response) => {
    if (!realtimeEventsEnabled) {
      response.status(404).json({
        error: 'Realtime events are disabled. Set REALTIME_EVENTS_ENABLED=true to enable SSE stream.'
      });
      return;
    }

    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders?.();

    const connectedEvent: RealtimeEventEnvelope = {
      type: 'connected',
      timestamp: new Date().toISOString(),
      payload: {
        requesterId: getRequesterId(request) || null,
        path: realtimeEventsPath
      }
    };

    response.write(`event: connected\ndata: ${JSON.stringify(connectedEvent)}\n\n`);
    realtimeClients.add(response);

    const keepAlive = setInterval(() => {
      response.write(': keep-alive\n\n');
    }, 25000);

    request.on('close', () => {
      clearInterval(keepAlive);
      realtimeClients.delete(response);
    });
  });

  app.get('/api/connect/agent-statuses', async (_request, response) => {
    const config = getConnectRuntimeConfig();
    if (!config) {
      response.status(400).json({
        error: 'CONNECT_INSTANCE_ID and CONNECT_REGION must be configured on backend'
      });
      return;
    }

    try {
      const connectClient = new ConnectClient({ region: config.region });

      let nextToken: string | undefined;
      const statuses: Array<{ id: string; name: string; type: string }> = [];

      do {
        const output = await connectClient.send(
          new ListAgentStatusesCommand({
            InstanceId: config.instanceId,
            NextToken: nextToken,
            MaxResults: 100
          })
        );

        for (const status of output.AgentStatusSummaryList ?? []) {
          if (status.Id && status.Name && status.Type) {
            statuses.push({
              id: status.Id,
              name: status.Name,
              type: status.Type
            });
          }
        }

        nextToken = output.NextToken;
      } while (nextToken);

      response.json({
        instanceId: config.instanceId,
        statuses
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown list status error';
      response.status(502).json({
        error: `Unable to list agent statuses through AWS SDK: ${message}`
      });
    }
  });

  app.post('/api/connect/agent/status', async (request, response) => {
    const config = getConnectRuntimeConfig();
    if (!config) {
      response.status(400).json({
        error: 'CONNECT_INSTANCE_ID and CONNECT_REGION must be configured on backend'
      });
      return;
    }

    const providedAgentId = String(request.body?.agentId ?? '');
    const providedAgentArn = String(request.body?.agentArn ?? '');
    const agentId = getAgentIdFromInput(providedAgentId, providedAgentArn);

    if (!agentId) {
      response.status(400).json({
        error: 'agentId or agentArn is required'
      });
      return;
    }

    const agentInstanceId = getInstanceIdFromAgentArn(providedAgentArn);
    if (agentInstanceId && agentInstanceId !== config.instanceId) {
      response.status(400).json({
        error:
          'agentArn instance does not match backend CONNECT_INSTANCE_ID. Ensure CCP, backend config, and agent identity are all from the same Connect instance.',
        providedAgentInstanceId: agentInstanceId,
        configuredInstanceId: config.instanceId
      });
      return;
    }

    try {
      const preferredFilter = agentId || providedAgentArn.trim();
      const agentStatus = await getCurrentAgentStatus({
        region: config.region,
        instanceId: config.instanceId,
        agentFilterValue: preferredFilter
      });

      const resolvedStatusName = agentStatus.statusName ?? 'Offline';
      const usedOfflineFallback = !agentStatus.statusName;

      response.json({
        success: true,
        agentId,
        agentArn: providedAgentArn || null,
        statusName: resolvedStatusName,
        matchedFilter: agentStatus.matchedFilter,
        matchedUser: agentStatus.matchedUser,
        usedOfflineFallback
      });

      emitRealtimeEvent({
        type: 'agent-status',
        timestamp: new Date().toISOString(),
        payload: {
          agentId,
          agentArn: providedAgentArn || null,
          statusName: resolvedStatusName,
          usedOfflineFallback
        }
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown agent status error';
      response.status(502).json({
        error: `Unable to read current agent status through AWS SDK: ${message}`
      });
    }
  });

  app.post('/api/connect/agent/ready', async (request, response) => {
    const config = getConnectRuntimeConfig();
    if (!config) {
      response.status(400).json({
        error: 'CONNECT_INSTANCE_ID and CONNECT_REGION must be configured on backend'
      });
      return;
    }

    const providedAgentId = String(request.body?.agentId ?? '');
    const providedAgentArn = String(request.body?.agentArn ?? '');
    const preferredStatusName =
      String(request.body?.statusName ?? process.env.CONNECT_AVAILABLE_STATUS_NAME ?? 'Available').trim() ||
      'Available';

    const agentId = getAgentIdFromInput(providedAgentId, providedAgentArn);
    if (!agentId) {
      response.status(400).json({
        error: 'agentId or agentArn is required'
      });
      return;
    }

    const agentInstanceId = getInstanceIdFromAgentArn(providedAgentArn);
    if (agentInstanceId && agentInstanceId !== config.instanceId) {
      response.status(400).json({
        error:
          'agentArn instance does not match backend CONNECT_INSTANCE_ID. Ensure CCP, backend config, and agent identity are all from the same Connect instance.',
        providedAgentInstanceId: agentInstanceId,
        configuredInstanceId: config.instanceId
      });
      return;
    }

    try {
      const connectClient = new ConnectClient({ region: config.region });
      const resolvedStatus = await resolveAvailableStatusId({
        connectClient,
        instanceId: config.instanceId,
        preferredStatusName
      });

      await connectClient.send(
        new PutUserStatusCommand({
          InstanceId: config.instanceId,
          UserId: agentId,
          AgentStatusId: resolvedStatus.statusId
        })
      );

      response.json({
        success: true,
        instanceId: config.instanceId,
        agentId,
        statusName: resolvedStatus.statusName,
        statusId: resolvedStatus.statusId
      });

      emitRealtimeEvent({
        type: 'agent-ready',
        timestamp: new Date().toISOString(),
        payload: {
          instanceId: config.instanceId,
          agentId,
          statusName: resolvedStatus.statusName,
          statusId: resolvedStatus.statusId
        }
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown agent ready error';
      response.status(502).json({
        error: `Unable to set agent ready through AWS SDK: ${message}`
      });
    }
  });

  app.post('/api/connect/recording', async (request, response) => {
    const action = String(request.body?.action ?? '').trim().toLowerCase();
    const contactId = String(request.body?.contactId ?? '').trim();
    const initialContactId = String(request.body?.initialContactId ?? contactId).trim();
    const requestedRecordingType = String(request.body?.recordingType ?? 'AGENT').trim().toUpperCase();
    const recordingType =
      requestedRecordingType === 'IVR' || requestedRecordingType === 'SCREEN' ? requestedRecordingType : 'AGENT';

    if (!isRecordingAction(action)) {
      response.status(400).json({
        error: 'action is required and must be one of: start, pause, resume, stop'
      });
      return;
    }

    if (!contactId) {
      response.status(400).json({
        error: 'contactId is required'
      });
      return;
    }

    if (!initialContactId) {
      response.status(400).json({
        error: 'initialContactId is required'
      });
      return;
    }

    const config = getConnectRuntimeConfig();

    if (!config) {
      response.status(400).json({
        error: 'CONNECT_INSTANCE_ID and CONNECT_REGION must be configured on backend'
      });
      return;
    }

    try {
      await runAwsConnectRecordingAction({
        action,
        region: config.region,
        instanceId: config.instanceId,
        contactId,
        initialContactId,
        contactRecordingType: recordingType
      });

      response.json({
        success: true,
        action,
        contactId,
        initialContactId,
        recordingType
      });

      emitRealtimeEvent({
        type: 'recording-action',
        timestamp: new Date().toISOString(),
        payload: {
          action,
          contactId,
          initialContactId,
          recordingType
        }
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown recording API error';
      response.status(502).json({
        error: `Unable to ${action} recording through AWS SDK: ${message}`
      });
    }
  });

  app.post('/api/cases/:caseId/validate', (request, response) => {
    const action = String(request.body?.action ?? '').trim().toLowerCase();
    const participantId = String(request.body?.participantId ?? '').trim();
    const requesterId = getRequesterId(request);
    const admin = hasAdminOverride(request);
    const { caseId } = request.params;

    if (!isCaseInteractionAction(action)) {
      response.status(400).json({
        error: 'action is required and must be one of: start-call, add-participant'
      });
      return;
    }

    const record = caseRecords.find((caseRecord) => caseRecord.caseId === caseId);
    if (!record) {
      response.status(404).json({
        error: `Case ${caseId} not found`
      });
      return;
    }

    const assigned = record.assignedAgentIds.includes(requesterId);
    if (!admin && !assigned) {
      response.status(403).json({
        error: `Requester ${requesterId || '<unknown>'} is not allowed to interact with case ${caseId}`
      });
      return;
    }

    if (!record.conferenceEnabled) {
      response.status(409).json({
        error: `Conference is disabled for case ${caseId}`
      });
      return;
    }

    if (record.status === 'closed') {
      response.status(409).json({
        error: `Case ${caseId} is closed and cannot start or add call participants`
      });
      return;
    }

    if (action === 'add-participant') {
      if (!participantId) {
        response.status(400).json({
          error: 'participantId is required for add-participant validation'
        });
        return;
      }

      const participant = record.roster.find((candidate) => candidate.id === participantId);
      if (!participant) {
        response.status(404).json({
          error: `Participant ${participantId} not found in case ${caseId}`
        });
        return;
      }

      if (participant.bridgeAnchor) {
        response.status(409).json({
          error: `Participant ${participantId} is a bridge anchor and cannot be added as a secondary participant`
        });
        return;
      }
    }

    response.json({
      allowed: true,
      action,
      caseId,
      requesterId,
      adminOverride: admin
    });
  });

  app.post('/api/connect/outbound/start', async (request, response) => {
    const destinationPhoneNumber = String(request.body?.destinationPhoneNumber ?? '').trim();
    const caseId = String(request.body?.caseId ?? '').trim();
    const requesterId = String(request.body?.requesterId ?? '').trim();

    if (!destinationPhoneNumber) {
      response.status(400).json({
        error: 'destinationPhoneNumber is required'
      });
      return;
    }

    const connectConfig = getConnectRuntimeConfig();
    if (!connectConfig) {
      response.status(400).json({
        error: 'CONNECT_INSTANCE_ID and CONNECT_REGION must be configured on backend'
      });
      return;
    }

    const outboundConfig = getOutboundVoiceRuntimeConfig();
    if (!outboundConfig) {
      response.status(400).json({
        error: 'CONNECT_OUTBOUND_CONTACT_FLOW_ID must be configured on backend'
      });
      return;
    }

    try {
      const connectClient = new ConnectClient({ region: connectConfig.region });

      const outboundResult = await connectClient.send(
        new StartOutboundVoiceContactCommand({
          InstanceId: connectConfig.instanceId,
          ContactFlowId: outboundConfig.contactFlowId,
          DestinationPhoneNumber: destinationPhoneNumber,
          SourcePhoneNumber: outboundConfig.sourcePhoneNumber,
          QueueId: outboundConfig.queueId,
          Attributes: {
            caseId,
            requesterId
          },
          ClientToken: `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
        })
      );

      response.json({
        success: true,
        caseId: caseId || null,
        destinationPhoneNumber,
        contactId: outboundResult.ContactId ?? null
      });

      emitRealtimeEvent({
        type: 'outbound-call-started',
        timestamp: new Date().toISOString(),
        payload: {
          caseId: caseId || null,
          destinationPhoneNumber,
          contactId: outboundResult.ContactId ?? null
        }
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown outbound call error';
      response.status(502).json({
        error: `Unable to start outbound voice contact through AWS SDK: ${message}`
      });
    }
  });

  app.get('/api/cases', (request, response) => {
    const requesterId = getRequesterId(request);
    const admin = hasAdminOverride(request);

    if (!requesterId && !admin) {
      response.status(400).json({
        error: 'requesterId is required unless adminOverride is true'
      });
      return;
    }

    const visibleCases = caseRecords.filter((record) => {
      if (admin) {
        return true;
      }

      return record.assignedAgentIds.includes(requesterId);
    });

    response.json({
      requesterId,
      adminOverride: admin,
      cases: visibleCases.map((record) => ({
        caseId: record.caseId,
        title: record.title,
        status: record.status,
        conferenceEnabled: record.conferenceEnabled,
        assignedToRequester: record.assignedAgentIds.includes(requesterId)
      }))
    });
  });

  app.get('/api/cases/:caseId', (request, response) => {
    const requesterId = getRequesterId(request);
    const admin = hasAdminOverride(request);
    const { caseId } = request.params;

    const record = caseRecords.find((caseRecord) => caseRecord.caseId === caseId);
    if (!record) {
      response.status(404).json({
        error: `Case ${caseId} not found`
      });
      return;
    }

    const assigned = record.assignedAgentIds.includes(requesterId);
    if (!admin && !assigned) {
      response.status(403).json({
        error: `Requester ${requesterId || '<unknown>'} is not assigned to case ${caseId}`
      });
      return;
    }

    response.json({
      caseId: record.caseId,
      title: record.title,
      status: record.status,
      conferenceEnabled: record.conferenceEnabled,
      assignedAgentIds: record.assignedAgentIds,
      requesterId,
      requesterAssigned: assigned,
      adminOverride: admin,
      roster: record.roster
    });
  });

  return app;
}
