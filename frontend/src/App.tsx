import { useCallback, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';

import CasesPage from './pages/CasesPage';
import CcpPage from './pages/CcpPage';
import ConfigurationPage from './pages/ConfigurationPage';
import OutboundCallsPage from './pages/OutboundCallsPage';
import { buildApiUrl } from './lib/api';
import { AgentIdentity, ConnectConfig, HealthResponse } from './types';

const defaultConnectConfig: ConnectConfig = {
  ccpUrl: '',
  loginPopup: true,
  region: '',
  softphone: true,
  availableStatusName: 'Available',
  realtimeEventsEnabled: false,
  realtimeEventsPath: '/realtime/stream'
};

function App() {
  const location = useLocation();
  const isCcpRoute = location.pathname === '/ccp';
  const [isNavOpen, setIsNavOpen] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [connectConfig, setConnectConfig] = useState<ConnectConfig>(defaultConnectConfig);
  const [connectConfigError, setConnectConfigError] = useState<string | null>(null);
  const [agentSessionReady, setAgentSessionReady] = useState(false);
  const [requesterId] = useState('agent-ajay');
  const [adminOverride] = useState(false);
  const [adminToken] = useState('');
  const [agentIdentity, setAgentIdentity] = useState<AgentIdentity>({
    agentArn: null,
    agentId: null
  });
  const [agentStatusName, setAgentStatusName] = useState<string | null>(null);
  const [agentStatusRefreshPending, setAgentStatusRefreshPending] = useState(false);

  const resolvedAgentStatusName = agentStatusName?.trim() || 'Offline';

  const handleAgentIdentityChange = useCallback((nextIdentity: AgentIdentity) => {
    setAgentIdentity((currentIdentity) => {
      const nextAgentArn = nextIdentity.agentArn?.trim() || null;
      const nextAgentId = nextIdentity.agentId?.trim() || null;

      if (!nextAgentArn && !nextAgentId) {
        return currentIdentity;
      }

      return {
        agentArn: nextAgentArn ?? currentIdentity.agentArn,
        agentId: nextAgentId ?? currentIdentity.agentId
      };
    });
  }, []);

  useEffect(() => {
    async function loadData() {
      try {
        const [healthResponse, connectConfigResponse] = await Promise.all([
          fetch(buildApiUrl('/health')),
          fetch(buildApiUrl('/connect/config'))
        ]);

        if (!healthResponse.ok) {
          throw new Error(`Health request failed with status ${healthResponse.status}`);
        }

        if (!connectConfigResponse.ok) {
          throw new Error(`Connect config request failed with status ${connectConfigResponse.status}`);
        }

        const healthPayload = (await healthResponse.json()) as HealthResponse;
        const connectConfigPayload = (await connectConfigResponse.json()) as ConnectConfig;

        setHealth(healthPayload);
        setConnectConfig(connectConfigPayload);
      } catch (requestError) {
        const message = requestError instanceof Error ? requestError.message : 'Unknown error';

        if (message.toLowerCase().includes('health')) {
          setHealthError(message);
        } else {
          setConnectConfigError(message);
        }
      }
    }

    loadData();
  }, []);

  const refreshAgentStatus = useCallback(async () => {
    const identifier = {
      agentArn: agentIdentity.agentArn ?? '',
      agentId: agentIdentity.agentId ?? ''
    };

    if (!identifier.agentArn && !identifier.agentId) {
      throw new Error('Agent identity is not available yet. Open CCP page and complete sign-in first.');
    }

    setAgentStatusRefreshPending(true);
    try {
      const response = await fetch(buildApiUrl('/connect/agent/status'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(identifier)
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        const error = typeof payload?.error === 'string' ? payload.error : `Request failed (${response.status})`;
        throw new Error(error);
      }

      const payload = (await response.json()) as { statusName?: string | null };
      setAgentStatusName(payload.statusName?.trim() || null);
    } catch (error) {
      throw error;
    } finally {
      setAgentStatusRefreshPending(false);
    }
  }, [agentIdentity.agentArn, agentIdentity.agentId]);

  useEffect(() => {
    setIsNavOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!isNavOpen) {
      return;
    }

    const handleEscapeKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsNavOpen(false);
      }
    };

    window.addEventListener('keydown', handleEscapeKey);
    return () => {
      window.removeEventListener('keydown', handleEscapeKey);
    };
  }, [isNavOpen]);

  return (
    <main className="app-shell">
      <header className="app-topbar">
        <div className="app-brand">
          <h1>Case Manager</h1>
        </div>

        <div className="app-topbar-row">
          <button
            type="button"
            className="nav-toggle"
            aria-label="Toggle navigation"
            aria-expanded={isNavOpen}
            onClick={() => setIsNavOpen((current) => !current)}
          >
            ☰
          </button>

          <nav className={`top-nav ${isNavOpen ? 'open' : ''}`}>
            <NavLink to="/cases" className={({ isActive }) => `tab-link${isActive ? ' tab-link-active' : ''}`}>
              Cases
            </NavLink>
            <NavLink to="/ccp" className={({ isActive }) => `tab-link${isActive ? ' tab-link-active' : ''}`}>
              CCP
            </NavLink>
            <NavLink to="/config" className={({ isActive }) => `tab-link${isActive ? ' tab-link-active' : ''}`}>
              Config
            </NavLink>
          </nav>

          <div className="topbar-status">
            <span className="topbar-agent-name">{requesterId}</span>
            <span className="status-pill topbar-status-pill">{resolvedAgentStatusName}</span>
            {agentStatusRefreshPending ? <span className="topbar-status-meta">Updating...</span> : null}
            <button
              type="button"
              className="icon-button"
              title="Refresh status"
              aria-label="Refresh status"
              onClick={() => {
                void refreshAgentStatus().catch(() => undefined);
              }}
              disabled={agentStatusRefreshPending}
            >
              ↻
            </button>
          </div>
        </div>
      </header>

      <button
        type="button"
        className={`nav-backdrop ${isNavOpen ? 'show' : ''}`}
        aria-label="Close navigation"
        onClick={() => setIsNavOpen(false)}
      />

      <div className="app-content">
        <section className={isCcpRoute ? 'route-visible' : 'route-hidden'}>
          <CcpPage
            connectConfig={connectConfig}
            onAgentSessionReady={() => setAgentSessionReady(true)}
            onAgentIdentityChange={handleAgentIdentityChange}
            onAgentStatusChange={setAgentStatusName}
          />
        </section>

        <Routes>
          <Route path="/" element={<Navigate to="/cases" replace />} />
          <Route path="/ccp" element={null} />
          <Route
            path="/calls"
            element={
              <section className="route-visible">
                <OutboundCallsPage
                  agentSessionReady={agentSessionReady}
                  requesterId={requesterId}
                  adminOverride={adminOverride}
                  adminToken={adminToken}
                  connectConfig={connectConfig}
                  agentIdentity={agentIdentity}
                  agentStatusName={agentStatusName}
                  onRefreshAgentStatus={refreshAgentStatus}
                  onAgentStatusChange={setAgentStatusName}
                />
              </section>
            }
          />
          <Route
            path="/cases"
            element={
              <section className="route-visible">
                <CasesPage
                  requesterId={requesterId}
                  adminOverride={adminOverride}
                  adminToken={adminToken}
                />
              </section>
            }
          />
          <Route
            path="/calls/:caseId"
            element={
              <section className="route-visible">
                <OutboundCallsPage
                  agentSessionReady={agentSessionReady}
                  requesterId={requesterId}
                  adminOverride={adminOverride}
                  adminToken={adminToken}
                  connectConfig={connectConfig}
                  agentIdentity={agentIdentity}
                  agentStatusName={agentStatusName}
                  onRefreshAgentStatus={refreshAgentStatus}
                  onAgentStatusChange={setAgentStatusName}
                />
              </section>
            }
          />
          <Route
            path="/config"
            element={
              <section className="route-visible">
                <ConfigurationPage
                  health={health}
                  healthError={healthError}
                  connectConfig={connectConfig}
                  connectConfigError={connectConfigError}
                />
              </section>
            }
          />
        </Routes>
      </div>
    </main>
  );
}

export default App;
