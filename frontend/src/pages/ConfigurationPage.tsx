import { useMemo } from 'react';

import { ConnectConfig, HealthResponse } from '../types';

type ConfigurationPageProps = {
  health: HealthResponse | null;
  healthError: string | null;
  connectConfig: ConnectConfig;
  connectConfigError: string | null;
};

function ConfigurationPage({
  health,
  healthError,
  connectConfig,
  connectConfigError
}: ConfigurationPageProps) {
  const hasConnectConfig = useMemo(
    () => Boolean(connectConfig.ccpUrl && connectConfig.region),
    [connectConfig.ccpUrl, connectConfig.region]
  );

  const currentOrigin = window.location.origin;
  const ccpUrlLooksValid = useMemo(
    () => connectConfig.ccpUrl.includes('connect.aws') && connectConfig.ccpUrl.includes('ccp-v2'),
    [connectConfig.ccpUrl]
  );

  return (
    <>
      <section className="card">
        <h2>Backend status</h2>
        {healthError ? <p className="error">Backend unavailable: {healthError}</p> : null}
        {health ? <pre className="health">{JSON.stringify(health, null, 2)}</pre> : <p>Health not loaded yet.</p>}
      </section>

      <section className="card">
        <h2>Connect runtime config</h2>
        {connectConfigError ? <p className="error">Config load failed: {connectConfigError}</p> : null}
        <p>
          <strong>CCP URL:</strong> {connectConfig.ccpUrl || 'Missing'}
        </p>
        <p>
          <strong>Region:</strong> {connectConfig.region || 'Missing'}
        </p>
        <p>
          <strong>Login popup:</strong> {connectConfig.loginPopup ? 'Enabled' : 'Disabled'}
        </p>
        <p>
          <strong>Softphone:</strong> {connectConfig.softphone ? 'Enabled' : 'Disabled'}
        </p>
        <p>
          <strong>Target available status:</strong> {connectConfig.availableStatusName || 'Available'}
        </p>
        <p className={hasConnectConfig ? 'status' : 'error'}>
          {hasConnectConfig
            ? 'Connect config looks complete. If CCP is blank, verify AWS Connect allow-list and network access to the Streams CDN.'
            : 'Connect config is incomplete. Check `backend/.env`, then restart backend.'}
        </p>
        <p>
          <strong>CCP path check:</strong>{' '}
          {connectConfig.ccpUrl
            ? `Using ${connectConfig.ccpUrl}`
            : 'No CCP URL configured yet.'}
        </p>
      </section>

      <section className="card">
        <h2>If you see “AWS instance failed to connect”</h2>
        <ul className="checklist">
          <li>
            In Amazon Connect application integration, allow-list these origins:
            <code>{` ${currentOrigin}`}</code> and <code>http://127.0.0.1:5173</code>
          </li>
          <li>
            Confirm CCP URL format is <code>https://&lt;instance&gt;.my.connect.aws/ccp-v2/</code>
            {ccpUrlLooksValid ? ' (looks good in your current config).' : ' (current URL does not look like ccp-v2).'}
          </li>
          <li>
            For Chrome, allow popups and third-party cookies for both <code>{currentOrigin}</code> and your
            <code> .my.connect.aws</code> domain.
          </li>
          <li>
            If you prefer no popup/new-tab login behavior, set <code>CONNECT_LOGIN_POPUP=false</code> in
            <code> backend/.env</code>,
            restart backend, and hard refresh.
          </li>
          <li>Ensure your agent user can sign in to Connect and has routing/profile permissions for voice.</li>
          <li>Hard refresh after changes (`Ctrl+F5`) and retry from `/flow`.</li>
        </ul>
      </section>
    </>
  );
}

export default ConfigurationPage;
