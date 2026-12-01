const STREAMS_SCRIPT_ID = 'amazon-connect-streams-script';
const STREAMS_SCRIPT_URLS = [
  '/connect-streams-min.js',
  'https://connect-cdn.amazonaws.com/amazon-connect-streams/release/connect-streams-min.js'
];

export async function loadConnectStreamsScript(): Promise<void> {
  if (window.connect) {
    return;
  }

  const existingScript = document.getElementById(STREAMS_SCRIPT_ID) as HTMLScriptElement | null;
  if (existingScript) {
    await waitForScript(existingScript, existingScript.src || 'existing-script');
    if (!window.connect) {
      throw new Error('Amazon Connect Streams loaded, but window.connect is unavailable.');
    }
    return;
  }

  const errors: string[] = [];

  for (const scriptUrl of STREAMS_SCRIPT_URLS) {
    try {
      const script = document.createElement('script');
      script.id = STREAMS_SCRIPT_ID;
      script.src = scriptUrl;
      script.async = true;

      document.body.appendChild(script);
      await waitForScript(script, scriptUrl);

      if (!window.connect) {
        throw new Error('Script loaded, but window.connect is unavailable.');
      }

      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${scriptUrl}: ${message}`);

      const injectedScript = document.getElementById(STREAMS_SCRIPT_ID);
      if (injectedScript) {
        injectedScript.remove();
      }
    }
  }

  throw new Error(
    `Failed to load Amazon Connect Streams from local or CDN sources. Details: ${errors.join(' | ')}`
  );
}

function waitForScript(script: HTMLScriptElement, scriptUrl: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onLoad = () => {
      cleanup();
      resolve();
    };

    const onError = () => {
      cleanup();
      reject(new Error(`Failed to load script: ${scriptUrl}`));
    };

    const cleanup = () => {
      script.removeEventListener('load', onLoad);
      script.removeEventListener('error', onError);
    };

    script.addEventListener('load', onLoad);
    script.addEventListener('error', onError);

    if ((script as any).readyState === 'complete') {
      cleanup();
      resolve();
    }
  });
}
