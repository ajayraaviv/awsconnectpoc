import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { buildApiUrl } from '../lib/api';
import { loadConnectStreamsScript } from '../lib/connectStreams';
import { AgentIdentity, CaseDetailResponse, CaseParticipant, ConnectConfig } from '../types';

type OutboundCallsPageProps = {
  agentSessionReady: boolean;
  requesterId: string;
  adminOverride: boolean;
  adminToken: string;
  connectConfig: ConnectConfig;
  agentIdentity: AgentIdentity;
  agentStatusName: string | null;
  onRefreshAgentStatus: () => Promise<void>;
  onAgentStatusChange: (statusName: string | null) => void;
};

type ParticipantCallState = 'not-in-call' | 'inviting' | 'in-call' | 'removed' | 'invite-failed' | 'dropped';
type RecordingState = 'idle' | 'recording' | 'paused' | 'stopped';
type BridgeCallState = 'idle' | 'initiating' | 'dialing-anchor' | 'establishing' | 'active' | 'ending' | 'ended' | 'failed';

type ParticipantStatus = {
  state: ParticipantCallState;
  inBridge: boolean;
  lastError?: string;
  lastTransitionAt?: string;
};

const defaultParticipantStatus: ParticipantStatus = {
  state: 'not-in-call',
  inBridge: false
};

const participantStateLabel: Record<ParticipantCallState, string> = {
  'not-in-call': 'Not in call',
  inviting: 'Dialing',
  'in-call': 'In call',
  removed: 'Removed',
  'invite-failed': 'Invite failed',
  dropped: 'Dropped'
};

const participantStateIcon: Record<ParticipantCallState, string> = {
  'not-in-call': '•',
  inviting: '↻',
  'in-call': '✓',
  removed: '−',
  'invite-failed': '⚠',
  dropped: '⚠'
};

const bridgeStateLabel: Record<BridgeCallState, string> = {
  idle: 'Idle',
  initiating: 'Initial call initiation',
  'dialing-anchor': 'Dialing bridge anchor',
  establishing: 'Establishing bridge',
  active: 'Bridge active',
  ending: 'Ending bridge',
  ended: 'Bridge ended',
  failed: 'Bridge failed'
};

function buildInitialParticipantStatus(participants: CaseParticipant[]) {
  return participants.reduce((result, participant) => {
    result[participant.id] = {
      state: 'not-in-call',
      inBridge: false
    };

    return result;
  }, {} as Record<string, ParticipantStatus>);
}

function createParticipantStatus(
  state: ParticipantCallState,
  inBridge: boolean,
  options?: { lastError?: string; lastTransitionAt?: string }
): ParticipantStatus {
  return {
    state,
    inBridge,
    lastError: options?.lastError,
    lastTransitionAt: options?.lastTransitionAt ?? new Date().toISOString()
  };
}

function formatConnectFailure(error: unknown) {
  const raw = typeof error === 'string' ? error : JSON.stringify(error);
  const normalized = raw.toLowerCase();

  if (normalized.includes('outbound queue is misconfigured')) {
    return {
      userMessage:
        'Failed to start conference bridge: outbound queue is misconfigured. In Amazon Connect, set a valid default outbound queue for your agent/routing profile and ensure outbound calling is enabled.',
      debugMessage: raw
    };
  }

  if (normalized.includes('cannot dial third party destination')) {
    return {
      userMessage:
        'Failed to start conference bridge: third-party destination dialing is blocked by current Connect configuration. Verify outbound dialing permissions, queue, and destination number policy.',
      debugMessage: raw
    };
  }

  return {
    userMessage: `Failed to start conference bridge: ${raw}`,
    debugMessage: raw
  };
}

function formatPhoneForDisplay(value: string) {
  const raw = value.trim();
  if (!raw) {
    return '';
  }

  const extensionMatch = raw.match(/(?:;ext=|ext\.?|extension|x)\s*(\d+)\s*$/i);
  const extension = extensionMatch?.[1] ?? '';
  const baseValue = extensionMatch ? raw.slice(0, extensionMatch.index).trim() : raw;

  const hasLeadingPlus = baseValue.startsWith('+');
  const digits = baseValue.replace(/\D/g, '');
  if (!digits) {
    return raw;
  }

  let formattedBase = digits;
  if (digits.length === 10) {
    formattedBase = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  } else if (digits.length === 11 && digits.startsWith('1')) {
    formattedBase = `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  } else if (hasLeadingPlus) {
    formattedBase = `+${digits}`;
  }

  if (!extension) {
    return formattedBase;
  }

  return `${formattedBase} ext ${extension}`;
}

function OutboundCallsPage({
  agentSessionReady,
  requesterId,
  adminOverride,
  adminToken,
  connectConfig,
  agentIdentity,
  agentStatusName,
  onRefreshAgentStatus,
  onAgentStatusChange
}: OutboundCallsPageProps) {
  const { caseId: routeCaseId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const selectedCaseId =
    routeCaseId?.trim() ||
    searchParams.get('caseId')?.trim() ||
    searchParams.get('callId')?.trim() ||
    null;

  const noCasePromptShownRef = useRef(false);
  const [statusMessage, setStatusMessage] = useState(
    'Pick a case from Cases page, then start conference bridge.'
  );
  const [caseDetail, setCaseDetail] = useState<CaseDetailResponse | null>(null);
  const [caseLoading, setCaseLoading] = useState(false);
  const [caseError, setCaseError] = useState<string | null>(null);
  const [activeContactId, setActiveContactId] = useState<string | null>(null);
  const [activeInitialContactId, setActiveInitialContactId] = useState<string | null>(null);
  const [streamsReady, setStreamsReady] = useState(false);
  const [participantStatuses, setParticipantStatuses] = useState<Record<string, ParticipantStatus>>({});
  const [participantPhoneOverrides, setParticipantPhoneOverrides] = useState<Record<string, string>>({});
  const [participantPhoneEditorOpen, setParticipantPhoneEditorOpen] = useState<Record<string, boolean>>({});
  const [recordingState, setRecordingState] = useState<RecordingState>('idle');
  const [recordingPending, setRecordingPending] = useState(false);
  const [agentReadyPending, setAgentReadyPending] = useState(false);
  const [bridgeState, setBridgeState] = useState<BridgeCallState>('idle');

  const activeContactRef = useRef<any>(null);
  const startingAnchorIdRef = useRef<string | null>(null);

  const participants = useMemo(() => caseDetail?.roster ?? [], [caseDetail]);

  const bridgeAnchor = useMemo(
    () => participants.find((participant) => participant.bridgeAnchor) ?? participants[0],
    [participants]
  );

  const targetAvailableStatusName = (connectConfig.availableStatusName || 'Available').trim() || 'Available';
  const activeAgentIdentifier = agentIdentity.agentArn ?? agentIdentity.agentId;
  const isAgentCurrentlyAvailable =
    (agentStatusName ?? '').trim().toLowerCase() === targetAvailableStatusName.toLowerCase();

  useEffect(() => {
    if (selectedCaseId) {
      noCasePromptShownRef.current = false;
      return;
    }

    if (noCasePromptShownRef.current) {
      return;
    }

    noCasePromptShownRef.current = true;
    window.alert('Select a case first.');
    navigate('/cases', { replace: true });
  }, [navigate, selectedCaseId]);

  useEffect(() => {
    setParticipantStatuses(buildInitialParticipantStatus(participants));
  }, [participants]);

  useEffect(() => {
    setParticipantPhoneOverrides({});
    setParticipantPhoneEditorOpen({});
  }, [participants]);

  const normalizePhoneNumber = useCallback((value: string) => {
    return value.trim().replace(/[\s()-.]/g, '');
  }, []);

  const normalizeDialNumber = useCallback((value: string | null | undefined) => {
    return String(value ?? '').replace(/\s+/g, '');
  }, []);

  const loadCaseDetail = useCallback(async () => {
    if (!selectedCaseId) {
      setCaseDetail(null);
      setCaseError('No case selected. Go to Cases page and choose a case.');
      return;
    }

    setCaseLoading(true);
    setCaseError(null);

    try {
      const params = new URLSearchParams();
      if (requesterId.trim()) {
        params.set('requesterId', requesterId.trim());
      }
      if (adminOverride) {
        params.set('adminOverride', 'true');
      }
      if (adminToken.trim()) {
        params.set('adminToken', adminToken.trim());
      }

      const response = await fetch(`${buildApiUrl(`/cases/${selectedCaseId}`)}?${params.toString()}`);
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        const error = typeof payload?.error === 'string' ? payload.error : `Failed with status ${response.status}`;
        throw new Error(error);
      }

      const payload = (await response.json()) as CaseDetailResponse;
      setCaseDetail(payload);

      if (!payload.conferenceEnabled) {
        setStatusMessage('Conference is disabled for this case.');
      } else {
        setStatusMessage(`Case ${payload.caseId} loaded. Start conference bridge when ready.`);
      }

      if (!activeContactRef.current) {
        setBridgeState('idle');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown case loading error';
      setCaseError(message);
      setCaseDetail(null);
      setStatusMessage('Unable to load case roster.');
    } finally {
      setCaseLoading(false);
    }
  }, [adminOverride, adminToken, requesterId, selectedCaseId]);

  const ensureConnect = useCallback(() => {
    if (!window.connect) {
      throw new Error('Amazon Connect Streams not loaded. Open Config page and retry load.');
    }

    return window.connect;
  }, []);

  const loadStreams = useCallback(async () => {
    try {
      await loadConnectStreamsScript();
      setStreamsReady(true);
      setStatusMessage('Amazon Connect Streams loaded.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Streams loading error';
      setStreamsReady(false);
      setStatusMessage(message);
    }
  }, []);

  useEffect(() => {
    loadStreams();
  }, [loadStreams]);

  useEffect(() => {
    loadCaseDetail();
  }, [loadCaseDetail]);

  useEffect(() => {
    if (!connectConfig.realtimeEventsEnabled) {
      return;
    }

    const streamPath = connectConfig.realtimeEventsPath || '/realtime/stream';
    const eventSource = new EventSource(buildApiUrl(streamPath));

    const handleEnvelope = (rawEvent: MessageEvent) => {
      try {
        const parsed = JSON.parse(rawEvent.data) as {
          type?: string;
          payload?: Record<string, unknown>;
        };

        const eventType = parsed.type ?? rawEvent.type;
        const payload = parsed.payload ?? {};

        if (eventType === 'agent-status' || eventType === 'agent-ready') {
          const statusName = String(payload.statusName ?? '').trim();
          if (statusName) {
            onAgentStatusChange(statusName);
          }
          return;
        }

        if (eventType === 'recording-action') {
          const action = String(payload.action ?? '').trim().toLowerCase();
          const contactId = String(payload.contactId ?? '').trim();
          if (!contactId || contactId !== activeContactId) {
            return;
          }

          const nextState: Record<string, RecordingState> = {
            start: 'recording',
            pause: 'paused',
            resume: 'recording',
            stop: 'stopped'
          };

          const mappedState = nextState[action];
          if (mappedState) {
            setRecordingState(mappedState);
          }
        }
      } catch {
        // ignore malformed event payloads
      }
    };

    eventSource.addEventListener('agent-status', handleEnvelope as EventListener);
    eventSource.addEventListener('agent-ready', handleEnvelope as EventListener);
    eventSource.addEventListener('recording-action', handleEnvelope as EventListener);

    eventSource.onerror = () => {
      setStatusMessage('Realtime updates disconnected. Using local state and manual refresh.');
    };

    return () => {
      eventSource.removeEventListener('agent-status', handleEnvelope as EventListener);
      eventSource.removeEventListener('agent-ready', handleEnvelope as EventListener);
      eventSource.removeEventListener('recording-action', handleEnvelope as EventListener);
      eventSource.close();
    };
  }, [
    activeContactId,
    connectConfig.realtimeEventsEnabled,
    connectConfig.realtimeEventsPath,
    onAgentStatusChange
  ]);

  useEffect(() => {
    if (!streamsReady) {
      return;
    }

    try {
      const connect = ensureConnect();
      connect.contact((contact) => {
        if (contact.getType() !== connect.ContactType.VOICE) {
          return;
        }

        contact.onConnected(() => {
          activeContactRef.current = contact;
          setActiveContactId(contact.getContactId());
          setActiveInitialContactId(contact.getInitialContactId?.() ?? contact.getContactId());
          setRecordingState('idle');
          setBridgeState('active');

          if (startingAnchorIdRef.current) {
            const anchorId = startingAnchorIdRef.current;
            setParticipantStatuses((current) => ({
              ...current,
              [anchorId]: createParticipantStatus('in-call', true)
            }));
            startingAnchorIdRef.current = null;
          }

          setStatusMessage('Conference bridge connected. Add participants with one click.');
        });

        contact.onEnded(() => {
          activeContactRef.current = null;
          setActiveContactId(null);
          setActiveInitialContactId(null);
          setRecordingState('idle');
          setBridgeState('ended');
          setParticipantStatuses(buildInitialParticipantStatus(participants));
          setStatusMessage('Bridge ended. Start conference bridge again.');
        });
      });

      connect.agent((agent) => {
        const syncAgentState = () => {
          const currentStateName = agent.getState?.()?.name?.trim();
          onAgentStatusChange(currentStateName || null);
        };

        syncAgentState();
        agent.onStateChange?.(syncAgentState);

        setStatusMessage('Agent session detected. You can place outbound calls.');
      });
    } catch {
      setStatusMessage('Open CCP page and authenticate first, then return here.');
    }
  }, [ensureConnect, onAgentStatusChange, participants, streamsReady]);

  const getParticipantDialNumber = useCallback(
    (participant: CaseParticipant) => {
      const overrideNumber = participantPhoneOverrides[participant.id]?.trim();
      return overrideNumber || participant.phoneNumber.trim();
    },
    [participantPhoneOverrides]
  );

  const hasConnectionForParticipant = useCallback(
    (participant: CaseParticipant) => {
      const activeContact = activeContactRef.current;
      if (!activeContact) {
        return false;
      }

      const participantNumber = normalizeDialNumber(getParticipantDialNumber(participant));
      if (!participantNumber) {
        return false;
      }

      const connections = activeContact.getConnections?.() ?? [];
      return connections.some((connection: any) => {
        const endpoint = connection.getEndpoint?.();
        const endpointPhone =
          endpoint?.phoneNumber || endpoint?.address || endpoint?.endpoint || endpoint?.phoneNumberString;
        return normalizeDialNumber(endpointPhone) === participantNumber;
      });
    },
    [getParticipantDialNumber, normalizeDialNumber]
  );

  const hasPhoneOverride = useCallback(
    (participant: CaseParticipant) => {
      const overrideNumber = participantPhoneOverrides[participant.id];
      return Boolean(overrideNumber && overrideNumber.trim());
    },
    [participantPhoneOverrides]
  );

  const handlePhoneOverrideBlur = useCallback(
    (participant: CaseParticipant) => {
      const currentOverride = participantPhoneOverrides[participant.id] ?? '';
      const normalizedOverride = normalizePhoneNumber(currentOverride);
      const normalizedOriginal = normalizePhoneNumber(participant.phoneNumber);

      if (!normalizedOverride || normalizedOverride === normalizedOriginal) {
        setParticipantPhoneOverrides((current) => {
          const next = { ...current };
          delete next[participant.id];
          return next;
        });
        setParticipantPhoneEditorOpen((current) => ({
          ...current,
          [participant.id]: false
        }));
        return;
      }

      setParticipantPhoneOverrides((current) => ({
        ...current,
        [participant.id]: normalizedOverride
      }));
    },
    [normalizePhoneNumber, participantPhoneOverrides]
  );

  useEffect(() => {
    if (!activeContactId || !participants.length) {
      return;
    }

    const syncParticipantConnectionStates = () => {
      setParticipantStatuses((current) => {
        let changed = false;
        const next = { ...current };

        for (const participant of participants) {
          const existing = next[participant.id] ?? defaultParticipantStatus;
          const hasConnection = hasConnectionForParticipant(participant);

          let nextState = existing.state;
          if (hasConnection) {
            nextState = 'in-call';
          } else if (existing.state === 'in-call') {
            nextState = 'dropped';
          }

          const nextEntry: ParticipantStatus = {
            ...existing,
            inBridge: hasConnection,
            state: nextState,
            lastError: nextState === 'invite-failed' ? existing.lastError : undefined,
            lastTransitionAt:
              nextState !== existing.state ? new Date().toISOString() : existing.lastTransitionAt
          };

          if (nextEntry.inBridge !== existing.inBridge || nextEntry.state !== existing.state) {
            next[participant.id] = nextEntry;
            changed = true;
          }
        }

        return changed ? next : current;
      });
    };

    syncParticipantConnectionStates();
    const intervalId = window.setInterval(syncParticipantConnectionStates, 1500);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [activeContactId, hasConnectionForParticipant, participants]);

  const ensureAgentAvailableBeforeDial = useCallback(async () => {
    if (isAgentCurrentlyAvailable) {
      return true;
    }

    if (!activeAgentIdentifier) {
      setStatusMessage('Agent identity is unavailable. Re-open CCP page and retry.');
      return false;
    }

    setAgentReadyPending(true);

    try {
      const response = await fetch(buildApiUrl('/connect/agent/ready'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          agentArn: agentIdentity.agentArn,
          agentId: agentIdentity.agentId,
          statusName: targetAvailableStatusName
        })
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        const error = typeof payload?.error === 'string' ? payload.error : `Request failed (${response.status})`;
        throw new Error(error);
      }

      const payload = (await response.json()) as { statusName?: string };
      const resolvedStatusName = payload.statusName?.trim() || targetAvailableStatusName;
      onAgentStatusChange(resolvedStatusName);
      try {
        await onRefreshAgentStatus();
      } catch {
        // keep flow moving as backend already set ready status
      }
      setStatusMessage(`Agent status set to ${resolvedStatusName}. Starting bridge dial...`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to set agent available state';
      setStatusMessage(`Unable to set agent status before bridge dial: ${message}`);
      return false;
    } finally {
      setAgentReadyPending(false);
    }
  }, [
    activeAgentIdentifier,
    agentIdentity.agentArn,
    agentIdentity.agentId,
    isAgentCurrentlyAvailable,
    onAgentStatusChange,
    onRefreshAgentStatus,
    targetAvailableStatusName
  ]);

  const validateCaseInteraction = useCallback(
    async (action: 'start-call' | 'add-participant', participantId?: string) => {
      if (!selectedCaseId) {
        throw new Error('No case selected.');
      }

      const params = new URLSearchParams();
      if (requesterId.trim()) {
        params.set('requesterId', requesterId.trim());
      }
      if (adminOverride) {
        params.set('adminOverride', 'true');
      }
      if (adminToken.trim()) {
        params.set('adminToken', adminToken.trim());
      }

      const response = await fetch(`${buildApiUrl(`/cases/${selectedCaseId}/validate`)}?${params.toString()}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          action,
          participantId: participantId ?? undefined
        })
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        const error = typeof payload?.error === 'string' ? payload.error : `Validation failed (${response.status})`;
        throw new Error(error);
      }
    },
    [adminOverride, adminToken, requesterId, selectedCaseId]
  );

  const startConferenceBridge = useCallback(async () => {
    if (!caseDetail?.conferenceEnabled) {
      setStatusMessage('Conference is disabled for this case.');
      return;
    }

    if (!bridgeAnchor) {
      setStatusMessage('No bridge anchor configured.');
      return;
    }

    if (activeContactRef.current) {
      setStatusMessage('Bridge already active. Add participants below.');
      return;
    }

    setBridgeState('initiating');

    const bridgeAnchorPhone = getParticipantDialNumber(bridgeAnchor);
    if (!bridgeAnchorPhone) {
      setStatusMessage(`Enter a phone number for ${bridgeAnchor.name} before starting the call.`);
      setParticipantStatuses((current) => ({
        ...current,
        [bridgeAnchor.id]: createParticipantStatus('invite-failed', false, {
          lastError: 'Missing phone number'
        })
      }));
      return;
    }

    const statusReady = await ensureAgentAvailableBeforeDial();
    if (!statusReady) {
      setBridgeState('failed');
      return;
    }

    try {
      await validateCaseInteraction('start-call');
      setBridgeState('dialing-anchor');

      const connect = ensureConnect();
      startingAnchorIdRef.current = bridgeAnchor.id;

      setParticipantStatuses((current) => ({
        ...current,
        [bridgeAnchor.id]: createParticipantStatus('inviting', false)
      }));

      connect.agent((agent) => {
        const endpoint = connect.Endpoint.byPhoneNumber(bridgeAnchorPhone);
        agent.connect(endpoint, {
          success: () => {
            setBridgeState('establishing');
            setStatusMessage(`Bridge dialing ${bridgeAnchor.name}...`);
          },
          failure: (error: unknown) => {
            const formattedError = formatConnectFailure(error);
            setBridgeState('failed');
            setParticipantStatuses((current) => ({
              ...current,
              [bridgeAnchor.id]: createParticipantStatus('invite-failed', false, {
                lastError: formattedError.debugMessage
              })
            }));
            setStatusMessage(formattedError.userMessage);
          }
        });
      });
    } catch (error) {
      const formattedError = formatConnectFailure(error);
      setBridgeState('failed');
      setParticipantStatuses((current) => ({
        ...current,
        [bridgeAnchor.id]: createParticipantStatus('invite-failed', false, {
          lastError: formattedError.debugMessage
        })
      }));
      setStatusMessage(formattedError.userMessage);
    }
  }, [
    agentIdentity.agentArn,
    agentIdentity.agentId,
    agentSessionReady,
    bridgeAnchor,
    caseDetail?.conferenceEnabled,
    ensureAgentAvailableBeforeDial,
    ensureConnect,
    getParticipantDialNumber,
    requesterId,
    selectedCaseId,
    validateCaseInteraction
  ]);

  const addParticipantToBridge = useCallback(
    async (participant: CaseParticipant) => {
      if (!agentSessionReady) {
        setStatusMessage('Complete CCP sign-in on the CCP page before adding participants.');
        return;
      }

      const activeContact = activeContactRef.current;
      if (!activeContact) {
        setStatusMessage('No active bridge found. Start conference bridge first.');
        return;
      }

      try {
        await validateCaseInteraction('add-participant', participant.id);

        const connect = ensureConnect();
        const participantPhone = getParticipantDialNumber(participant);
        if (!participantPhone) {
          setStatusMessage(`Enter a phone number for ${participant.name} before adding to call.`);
          return;
        }

        const endpoint = connect.Endpoint.byPhoneNumber(participantPhone);

        setParticipantStatuses((current) => ({
          ...current,
          [participant.id]: createParticipantStatus('inviting', false)
        }));

        activeContact.addConnection(endpoint, {
          success: () => {
            setParticipantStatuses((current) => ({
              ...current,
              [participant.id]: createParticipantStatus('in-call', true)
            }));
            setStatusMessage(`${participant.name} added to bridge.`);
          },
          failure: (error: unknown) => {
            setParticipantStatuses((current) => ({
              ...current,
              [participant.id]: createParticipantStatus('invite-failed', false, {
                lastError: String(error)
              })
            }));
            setStatusMessage(`Failed to add ${participant.name}: ${error}`);
          }
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to add participant';
        setStatusMessage(message);
      }
    },
    [agentSessionReady, ensureConnect, getParticipantDialNumber, validateCaseInteraction]
  );

  const endConferenceBridge = useCallback(() => {
    const activeContact = activeContactRef.current;
    if (!activeContact) {
      setStatusMessage('No active bridge to end.');
      return;
    }

    const resetBridgeState = (message: string) => {
      activeContactRef.current = null;
      setActiveContactId(null);
      setActiveInitialContactId(null);
      setRecordingState('idle');
      setBridgeState('ended');
      setParticipantStatuses(buildInitialParticipantStatus(participants));
      setStatusMessage(message);
    };

    try {
      setBridgeState('ending');
      if (activeContact.destroy) {
        activeContact.destroy({
          success: () => {
            resetBridgeState('Bridge ended for all participants.');
          },
          failure: (error: unknown) => {
              setBridgeState('failed');
            setStatusMessage(`Failed to end bridge: ${error}`);
          }
        });
        return;
      }

      const connections = activeContact.getConnections?.() ?? [];
      for (const connection of connections) {
        connection.destroy?.({});
      }

      if (activeContact.clear) {
        activeContact.clear({
          success: () => resetBridgeState('Bridge ended for all participants.'),
          failure: (error: unknown) => {
            setBridgeState('failed');
            setStatusMessage(`Failed to clear bridge: ${error}`);
          }
        });
        return;
      }

      if (activeContact.disconnectSelf) {
        activeContact.disconnectSelf({
          success: () => resetBridgeState('Bridge ended for all participants.'),
          failure: (error: unknown) => {
            setBridgeState('failed');
            setStatusMessage(`Failed to disconnect bridge: ${error}`);
          }
        });
        return;
      }

      setBridgeState('failed');
      setStatusMessage('Bridge end API not available for this contact object. End from CCP.');
    } catch (error) {
      setBridgeState('failed');
      const message = error instanceof Error ? error.message : 'Unable to end bridge';
      setStatusMessage(message);
    }
  }, [participants]);

  const sendRecordingAction = useCallback(
    async (action: 'start' | 'pause' | 'resume' | 'stop') => {
      if (!activeContactId) {
        setStatusMessage('No active bridge found. Start conference bridge first.');
        return;
      }

      setRecordingPending(true);

      try {
        const response = await fetch(buildApiUrl('/connect/recording'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            action,
            contactId: activeContactId,
            initialContactId: activeInitialContactId ?? activeContactId,
            recordingType: 'AGENT'
          })
        });

        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          const error = typeof payload?.error === 'string' ? payload.error : `Request failed with ${response.status}`;
          throw new Error(error);
        }

        const nextState: Record<'start' | 'pause' | 'resume' | 'stop', RecordingState> = {
          start: 'recording',
          pause: 'paused',
          resume: 'recording',
          stop: 'stopped'
        };

        setRecordingState(nextState[action]);
        setStatusMessage(`Recording ${action} request sent to AWS Connect.`);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to update recording';
        setStatusMessage(message);
      } finally {
        setRecordingPending(false);
      }
    },
    [activeContactId, activeInitialContactId]
  );

  const removeParticipantFromBridge = useCallback(
    (participant: CaseParticipant) => {
      const activeContact = activeContactRef.current;
      if (!activeContact) {
        setStatusMessage('No active bridge found.');
        return;
      }

      try {
        const connections = activeContact.getConnections?.() ?? [];
        const matchingConnection = connections.find((connection: any) => {
          const endpoint = connection.getEndpoint?.();
          const endpointPhone =
            endpoint?.phoneNumber || endpoint?.address || endpoint?.endpoint || endpoint?.phoneNumberString;
          return (
            String(endpointPhone ?? '').replace(/\s+/g, '') ===
            getParticipantDialNumber(participant).replace(/\s+/g, '')
          );
        });

        if (matchingConnection?.destroy) {
          matchingConnection.destroy({
            success: () => {
              setParticipantStatuses((current) => ({
                ...current,
                [participant.id]: createParticipantStatus('removed', false)
              }));
              setStatusMessage(`${participant.name} removed from bridge.`);
            },
            failure: (error: unknown) => {
              setStatusMessage(`Failed to remove ${participant.name}: ${error}`);
            }
          });
          return;
        }

        setParticipantStatuses((current) => ({
          ...current,
          [participant.id]: createParticipantStatus('removed', false)
        }));
        setStatusMessage(`${participant.name} marked as removed (connection lookup unavailable).`);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to remove participant';
        setStatusMessage(message);
      }
    },
    [getParticipantDialNumber]
  );

  const renderParticipantAction = useCallback(
    (participant: CaseParticipant) => {
      const participantStatus = participantStatuses[participant.id] ?? defaultParticipantStatus;
      const isBridgeActive = Boolean(activeContactId);
      const isButtonDisabled =
        !agentSessionReady || !streamsReady || participantStatus.state === 'inviting' || agentReadyPending;

      if (participant.bridgeAnchor) {
        return <span className="participant-anchor">Bridge anchor</span>;
      }

      if (participantStatus.inBridge) {
        return (
          <button
            type="button"
            onClick={() => removeParticipantFromBridge(participant)}
            disabled={isButtonDisabled}
            className="action-danger"
          >
            Remove participant
          </button>
        );
      }

      return (
        <button
          type="button"
          onClick={() => addParticipantToBridge(participant)}
          disabled={isButtonDisabled || !isBridgeActive}
          className="action-secondary"
        >
          {participantStatus.state === 'removed' ? 'Add back' : 'Add participant'}
        </button>
      );
    },
    [
      activeContactId,
      addParticipantToBridge,
      agentSessionReady,
      participantStatuses,
      removeParticipantFromBridge,
      streamsReady
    ]
  );

  const isBridgeActive = Boolean(activeContactId);
  const canStartBridge =
    Boolean(caseDetail?.conferenceEnabled) &&
    Boolean(bridgeAnchor) &&
    !isBridgeActive &&
    !agentReadyPending;

  const canEndBridge = isBridgeActive;
  const canToggleRecording =
    Boolean(activeContactId) &&
    !recordingPending &&
    !(recordingState === 'stopped' || recordingState === 'idle');

  const handleToggleCall = useCallback(() => {
    if (isBridgeActive) {
      endConferenceBridge();
      return;
    }

    startConferenceBridge();
  }, [endConferenceBridge, isBridgeActive, startConferenceBridge]);

  const handleToggleRecording = useCallback(() => {
    if (recordingState === 'recording' || recordingState === 'paused') {
      void sendRecordingAction('stop');
      return;
    }

    void sendRecordingAction('start');
  }, [recordingState, sendRecordingAction]);

  const handlePauseResumeRecording = useCallback(() => {
    if (recordingState === 'paused') {
      void sendRecordingAction('resume');
      return;
    }

    if (recordingState === 'recording') {
      void sendRecordingAction('pause');
    }
  }, [recordingState, sendRecordingAction]);

  const formatTransitionTime = useCallback((transitionIso: string | undefined) => {
    if (!transitionIso) {
      return '';
    }

    const dateValue = new Date(transitionIso);
    if (Number.isNaN(dateValue.getTime())) {
      return '';
    }

    return dateValue.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }, []);

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link to="/cases">Cases</Link>
        <span className="breadcrumb-separator">/</span>
        <span>Calls</span>
      </nav>

      <section className="card">
        <div className="call-header-row">
          <h2 className="call-subject-title">
            {caseDetail ? caseDetail.title : selectedCaseId ?? 'Subject not selected'}
          </h2>
        </div>
        <p className="participant-meta">{caseDetail ? caseDetail.caseId : 'No case selected'}</p>
        {caseLoading ? <p>Loading case roster...</p> : null}
        {caseError ? <p className="error">{caseError}</p> : null}
        {adminOverride ? <p className="status">Admin override active for this case.</p> : null}
        <p>
          <strong>Bridge:</strong> <span className={`pill pill-bridge-${bridgeState}`}>{bridgeStateLabel[bridgeState]}</span>
        </p>
        <p>
          <strong>Recording:</strong> {recordingState}
        </p>
        <div className="recording-actions compact-actions">
          <button
            type="button"
            onClick={() => handleToggleCall()}
            disabled={isBridgeActive ? !canEndBridge : !canStartBridge}
            className={isBridgeActive ? 'action-danger' : 'action-primary'}
          >
            {isBridgeActive ? 'End call' : 'Start call'}
          </button>
          <button
            type="button"
            onClick={() => handleToggleRecording()}
            disabled={!activeContactId || recordingPending}
            className={recordingState === 'recording' || recordingState === 'paused' ? 'action-danger' : 'action-secondary'}
          >
            {recordingState === 'recording' || recordingState === 'paused'
              ? 'Stop recording'
              : 'Start recording'}
          </button>
          <button
            type="button"
            onClick={() => handlePauseResumeRecording()}
            disabled={!canToggleRecording}
            className="action-secondary"
          >
            {recordingState === 'paused' ? 'Resume recording' : 'Pause recording'}
          </button>
        </div>
        <p className="status">{statusMessage}</p>
        {!caseDetail ? <p>Pick a case from <Link to="/cases">Cases</Link>.</p> : null}
        {!agentSessionReady ? <p>Sign in first from <Link to="/ccp">CCP</Link>.</p> : null}
        {(!streamsReady || !activeAgentIdentifier) && <p>For diagnostics and setup details, see <Link to="/config">Config</Link>.</p>}
      </section>

      <section className="card">
        <h3>Participants</h3>
        <ul className="participants-list">
          {participants.map((participant) => {
            const participantStatus = participantStatuses[participant.id] ?? defaultParticipantStatus;
            return (
              <li className="participant-row" key={participant.id}>
                <div className="participant-main">
                  <p className="participant-name">{participant.name}</p>
                  <p className="participant-meta">{participant.role}</p>
                  <p className="participant-meta">On file: {formatPhoneForDisplay(participant.phoneNumber)}</p>
                  {hasPhoneOverride(participant) ? (
                    <p className="participant-meta">Using: {formatPhoneForDisplay(getParticipantDialNumber(participant))}</p>
                  ) : null}
                  {participantPhoneEditorOpen[participant.id] ? (
                    <div className="participant-phone-editor">
                      <input
                        type="text"
                        className="participant-phone-input"
                        value={participantPhoneOverrides[participant.id] ?? ''}
                        onChange={(event) =>
                          setParticipantPhoneOverrides((current) => ({
                            ...current,
                            [participant.id]: event.target.value
                          }))
                        }
                        onBlur={() => handlePhoneOverrideBlur(participant)}
                        placeholder={formatPhoneForDisplay(participant.phoneNumber)}
                        aria-label={`Phone number override for ${participant.name}`}
                      />
                      <span className="participant-phone-hint">
                        Leave blank or match on-file to use on-file number.
                      </span>
                      <button
                        type="button"
                        className="action-secondary"
                        onClick={() =>
                          setParticipantPhoneEditorOpen((current) => ({
                            ...current,
                            [participant.id]: false
                          }))
                        }
                      >
                        Done
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="participant-inline-action"
                      onClick={() =>
                        setParticipantPhoneEditorOpen((current) => ({
                          ...current,
                          [participant.id]: true
                        }))
                      }
                    >
                      Use different number
                    </button>
                  )}
                </div>
                <div className="participant-side">
                  <span className={`pill pill-${participantStatus.state}`}>
                    {participantStateLabel[participantStatus.state]}
                  </span>
                  {participantStatus.lastTransitionAt ? (
                    <p className={`participant-transition-time participant-transition-${participantStatus.state}`}>
                      {participantStateIcon[participantStatus.state]} {participantStateLabel[participantStatus.state]}{' '}
                      {formatTransitionTime(participantStatus.lastTransitionAt)}
                    </p>
                  ) : null}
                  {hasPhoneOverride(participant) ? (
                    <button
                      type="button"
                      className="action-danger"
                      onClick={() => {
                        setParticipantPhoneOverrides((current) => {
                          const next = { ...current };
                          delete next[participant.id];
                          return next;
                        });
                        setParticipantPhoneEditorOpen((current) => ({
                          ...current,
                          [participant.id]: false
                        }));
                      }}
                    >
                      Use on file
                    </button>
                  ) : null}
                  <div className="participant-actions">{renderParticipantAction(participant)}</div>
                  {participantStatus.lastError ? <p className="error">{participantStatus.lastError}</p> : null}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

export default OutboundCallsPage;
