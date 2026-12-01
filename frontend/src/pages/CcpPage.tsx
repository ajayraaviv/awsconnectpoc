import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { loadConnectStreamsScript } from '../lib/connectStreams';
import { buildApiUrl } from '../lib/api';
import { AgentIdentity, ConnectConfig } from '../types';

type CcpPageProps = {
  connectConfig: ConnectConfig;
  onAgentSessionReady: () => void;
  onAgentIdentityChange: (identity: AgentIdentity) => void;
  onAgentStatusChange: (statusName: string | null) => void;
};

function parseAgentIdFromArn(agentArn: string | null) {
  if (!agentArn) {
    return null;
  }

  const marker = '/agent/';
  const markerIndex = agentArn.lastIndexOf(marker);
  if (markerIndex >= 0) {
    return agentArn.slice(markerIndex + marker.length).trim() || null;
  }

  const slashIndex = agentArn.lastIndexOf('/');
  if (slashIndex >= 0) {
    return agentArn.slice(slashIndex + 1).trim() || null;
  }

  return null;
}

function normalizeIdentityValue(value: unknown) {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed || null;
}

function resolveAgentIdentityFromStreams(agent: any): AgentIdentity {
  const configuration = agent.getConfiguration?.() ?? {};

  const arnCandidates = [
    agent.getARN?.(),
    agent.getArn?.(),
    configuration.agentArn,
    configuration.agentARN,
    configuration.agent?.arn,
    configuration.agent?.agentArn,
    configuration.agent?.agentARN,
    configuration.arn,
    configuration.user?.arn,
    configuration.userArn
  ];

  const idCandidates = [
    agent.getAgentId?.(),
    agent.getAgentID?.(),
    configuration.agentId,
    configuration.agentID,
    configuration.agent?.agentId,
    configuration.agent?.agentID,
    configuration.agent?.id,
    configuration.user?.userId,
    configuration.user?.id,
    configuration.userId
  ];

  const resolvedAgentArn = arnCandidates.map(normalizeIdentityValue).find(Boolean) ?? null;
  const directAgentId = idCandidates.map(normalizeIdentityValue).find(Boolean) ?? null;

  const derivedAgentId = parseAgentIdFromArn(resolvedAgentArn);
  const resolvedAgentId = directAgentId ?? derivedAgentId;

  return {
    agentArn: resolvedAgentArn,
    agentId: resolvedAgentId
  };
}

function CcpPage({
  connectConfig,
  onAgentSessionReady,
  onAgentIdentityChange,
  onAgentStatusChange
}: CcpPageProps) {
  const [statusMessage, setStatusMessage] = useState('Loading Amazon Connect Streams...');
  const [streamsReady, setStreamsReady] = useState(false);

  const ccpContainerRef = useRef<HTMLDivElement | null>(null);
  const ccpInitializedRef = useRef(false);
  const readinessRequestedRef = useRef(false);
  const sessionReadyNotifiedRef = useRef(false);
  const identityRetryTimerRef = useRef<number | null>(null);
  const identityResolvedRef = useRef(false);

  const canInitializeCcp = useMemo(
    () => Boolean(connectConfig.ccpUrl && streamsReady),
    [connectConfig.ccpUrl, streamsReady]
  );

  const ensureConnect = useCallback(() => {
    if (!window.connect) {
      throw new Error('Amazon Connect Streams not loaded. Open Config and retry load.');
    }

    return window.connect;
  }, []);

  const loadStreams = useCallback(async () => {
    try {
      await loadConnectStreamsScript();
      setStreamsReady(true);
      setStatusMessage('Amazon Connect Streams loaded. Initializing CCP...');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Streams loading error';
      setStreamsReady(false);
      setStatusMessage(message);
    }
  }, []);

  const clearIdentityRetry = useCallback(() => {
    if (identityRetryTimerRef.current !== null) {
      window.clearTimeout(identityRetryTimerRef.current);
      identityRetryTimerRef.current = null;
    }
  }, []);

  const resolveAgentIdentity = useCallback(
    (agent: any) => {
      const identity = resolveAgentIdentityFromStreams(agent);
      const { agentArn: resolvedAgentArn, agentId: resolvedAgentId } = identity;

      if (resolvedAgentArn || resolvedAgentId) {
        identityResolvedRef.current = true;
        clearIdentityRetry();
      }

      onAgentIdentityChange(identity);

      return {
        resolvedAgentArn,
        resolvedAgentId
      };
    },
    [clearIdentityRetry, onAgentIdentityChange]
  );

  const scheduleIdentityRetry = useCallback(
    (agent: any, attempt: number) => {
      if (identityResolvedRef.current || attempt >= 8) {
        return;
      }

      clearIdentityRetry();
      identityRetryTimerRef.current = window.setTimeout(() => {
        resolveAgentIdentity(agent);
        scheduleIdentityRetry(agent, attempt + 1);
      }, 1500);
    },
    [clearIdentityRetry, resolveAgentIdentity]
  );

  const initializeCcp = useCallback(() => {
    if (ccpInitializedRef.current || !canInitializeCcp) {
      return;
    }

    const container = ccpContainerRef.current;
    if (!container) {
      return;
    }

    try {
      const connect = ensureConnect();
      connect.core.initCCP(container, {
        ccpUrl: connectConfig.ccpUrl,
        loginPopup: connectConfig.loginPopup,
        loginPopupAutoClose: true,
        softphone: {
          allowFramedSoftphone: connectConfig.softphone,
          disableRingtone: false
        },
        region: connectConfig.region || undefined,
        pageOptions: {
          enableAudioDeviceSettings: true,
          enablePhoneTypeSettings: true
        }
      });

      connect.agent(async (agent) => {
        const { resolvedAgentArn, resolvedAgentId } = resolveAgentIdentity(agent);
        scheduleIdentityRetry(agent, 0);

        const attemptBackendReadySync = async (
          agentArnForRequest: string | null,
          agentIdForRequest: string | null
        ) => {
          if (readinessRequestedRef.current) {
            return;
          }

          if (!agentArnForRequest && !agentIdForRequest) {
            setStatusMessage(
              'CCP authenticated. Waiting for Streams to expose agent identity before backend ready sync.'
            );
            return;
          }

          readinessRequestedRef.current = true;

          try {
            const response = await fetch(buildApiUrl('/connect/agent/ready'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                agentArn: agentArnForRequest,
                agentId: agentIdForRequest
              })
            });

            if (!response.ok) {
              const payload = await response.json().catch(() => ({}));
              const error =
                typeof payload?.error === 'string' ? payload.error : `Request failed (${response.status})`;
              throw new Error(error);
            }

            const payload = (await response.json()) as { statusName?: string };
            onAgentStatusChange(payload.statusName?.trim() || connectConfig.availableStatusName || 'Available');
            setStatusMessage(`CCP is ready. Agent set to ${payload.statusName ?? 'Available'} by backend.`);
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unable to set agent ready';
            setStatusMessage(`CCP authenticated. Backend could not set ready status automatically: ${message}`);
          }
        };

        const syncAgentState = () => {
          const currentStateName = agent.getState?.()?.name?.trim() || null;
          onAgentStatusChange(currentStateName);
          const identity = resolveAgentIdentity(agent);
          void attemptBackendReadySync(identity.resolvedAgentArn, identity.resolvedAgentId);
        };

        syncAgentState();
        agent.onStateChange?.(syncAgentState);

        if (!sessionReadyNotifiedRef.current) {
          onAgentSessionReady();
          sessionReadyNotifiedRef.current = true;
        }

        void attemptBackendReadySync(resolvedAgentArn, resolvedAgentId);
      });

      ccpInitializedRef.current = true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to initialize CCP';
      setStatusMessage(message);
    }
  }, [
    canInitializeCcp,
    connectConfig,
    ensureConnect,
    onAgentIdentityChange,
    onAgentSessionReady,
    onAgentStatusChange
  ]);

  useEffect(() => {
    loadStreams();
  }, [loadStreams]);

  useEffect(() => {
    if (!connectConfig.ccpUrl) {
      setStatusMessage('Set CONNECT_CCP_URL in `backend/.env` and restart backend.');
      return;
    }

    initializeCcp();
  }, [connectConfig.ccpUrl, initializeCcp]);

  useEffect(() => {
    return () => {
      clearIdentityRetry();
    };
  }, [clearIdentityRetry]);

  return (
    <>
      <section className="card">
        <h2>CCP Session</h2>
        <p className="status">{statusMessage}</p>
        <p>
          <strong>Streams:</strong> {streamsReady ? 'Ready' : 'Not ready'}
        </p>
        {!streamsReady ? (
          <button type="button" onClick={() => loadStreams()}>
            Retry Streams load
          </button>
        ) : null}
      </section>

      <section className="card">
        <h2>Embedded CCP</h2>
        <div id="ccp-container" ref={ccpContainerRef} className="ccp-container" />
      </section>
    </>
  );
}

export default CcpPage;
