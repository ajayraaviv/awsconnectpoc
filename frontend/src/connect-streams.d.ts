type ConnectInitOptions = {
  ccpUrl: string;
  loginPopup?: boolean;
  loginPopupAutoClose?: boolean;
  region?: string;
  softphone?: {
    allowFramedSoftphone?: boolean;
    disableRingtone?: boolean;
  };
  pageOptions?: {
    enableAudioDeviceSettings?: boolean;
    enablePhoneTypeSettings?: boolean;
  };
};

type ConnectEndpoint = {
  phoneNumber: string;
  address?: string;
  endpoint?: string;
  phoneNumberString?: string;
};

type ConnectConnection = {
  getConnectionId?: () => string;
  getEndpoint?: () => ConnectEndpoint;
  destroy?: (callbacks?: { success?: () => void; failure?: (error: unknown) => void }) => void;
};

type ConnectContact = {
  getType: () => string;
  getContactId: () => string;
  getInitialContactId?: () => string;
  getConnections?: () => ConnectConnection[];
  clear?: (callbacks?: { success?: () => void; failure?: (error: unknown) => void }) => void;
  disconnectSelf?: (callbacks?: { success?: () => void; failure?: (error: unknown) => void }) => void;
  onConnected: (callback: () => void) => void;
  onEnded: (callback: () => void) => void;
  addConnection: (
    endpoint: ConnectEndpoint,
    callbacks: {
      success: () => void;
      failure: (error: unknown) => void;
    }
  ) => void;
};

type ConnectAgent = {
  getAgentId?: () => string;
  getConfiguration?: () => {
    agentArn?: string;
    agentId?: string;
    arn?: string;
    agent?: {
      arn?: string;
      agentId?: string;
    };
    user?: {
      userId?: string;
    };
  };
  getState?: () => {
    name?: string;
    type?: string;
  };
  onStateChange?: (callback: () => void) => void;
  getARN?: () => string;
  connect: (
    endpoint: ConnectEndpoint,
    callbacks: {
      success: () => void;
      failure: (error: unknown) => void;
    }
  ) => void;
};

type ConnectGlobal = {
  core: {
    initCCP: (container: HTMLElement, options: ConnectInitOptions) => void;
  };
  ContactType: {
    VOICE: string;
  };
  Endpoint: {
    byPhoneNumber: (phoneNumber: string) => ConnectEndpoint;
  };
  agent: (callback: (agent: ConnectAgent) => void) => void;
  contact: (callback: (contact: ConnectContact) => void) => void;
};

declare global {
  interface Window {
    connect?: ConnectGlobal;
  }
}

export {};
