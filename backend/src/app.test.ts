import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from './app';

describe('GET /api/health', () => {
  it('returns health payload', async () => {
    const app = createApp();
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.service).toBe('backend');
    expect(typeof response.body.timestamp).toBe('string');
  });
});

describe('GET /api/connect/config', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('returns connect config from environment', async () => {
    process.env.CONNECT_CCP_URL = 'https://example.awsapps.com/connect/ccp-v2';
    process.env.CONNECT_REGION = 'us-east-1';
    process.env.CONNECT_LOGIN_POPUP = 'false';
    process.env.CONNECT_SOFTPHONE = 'true';
    process.env.CONNECT_AVAILABLE_STATUS_NAME = 'Available';
    process.env.CONNECT_OUTBOUND_CONTACT_FLOW_ID = 'flow-123';

    const app = createApp();
    const response = await request(app).get('/api/connect/config');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      ccpUrl: 'https://example.awsapps.com/connect/ccp-v2',
      loginPopup: false,
      region: 'us-east-1',
      softphone: true,
      availableStatusName: 'Available',
      outboundVoiceEnabled: true,
      realtimeEventsEnabled: false,
      realtimeEventsPath: '/realtime/stream'
    });
  });
});

describe('POST /api/connect/outbound/start', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('requires destinationPhoneNumber', async () => {
    process.env.CONNECT_INSTANCE_ID = 'instance-123';
    process.env.CONNECT_REGION = 'us-east-1';
    process.env.CONNECT_OUTBOUND_CONTACT_FLOW_ID = 'flow-123';

    const app = createApp();
    const response = await request(app).post('/api/connect/outbound/start').send({});

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('destinationPhoneNumber is required');
  });

  it('requires outbound contact flow configuration', async () => {
    process.env.CONNECT_INSTANCE_ID = 'instance-123';
    process.env.CONNECT_REGION = 'us-east-1';
    delete process.env.CONNECT_OUTBOUND_CONTACT_FLOW_ID;

    const app = createApp();
    const response = await request(app).post('/api/connect/outbound/start').send({
      destinationPhoneNumber: '+15551230001'
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('CONNECT_OUTBOUND_CONTACT_FLOW_ID');
  });
});

describe('GET /api/cases', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('returns assigned cases for requester', async () => {
    const app = createApp();
    const response = await request(app).get('/api/cases').query({ requesterId: 'agent-ajay' });

    expect(response.status).toBe(200);
    expect(Array.isArray(response.body.cases)).toBe(true);
    expect(response.body.cases.length).toBeGreaterThan(0);
    expect(response.body.cases.every((caseItem: any) => caseItem.assignedToRequester === true)).toBe(true);
  });

  it('allows admin override when token matches', async () => {
    process.env.ADMIN_OVERRIDE_TOKEN = 'secret-token';

    const app = createApp();
    const response = await request(app).get('/api/cases').query({
      requesterId: 'agent-ajay',
      adminOverride: 'true',
      adminToken: 'secret-token'
    });

    expect(response.status).toBe(200);
    expect(response.body.adminOverride).toBe(true);
    expect(response.body.cases.length).toBeGreaterThan(1);
  });
});

describe('GET /api/cases/:caseId', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('returns case roster when requester is assigned', async () => {
    const app = createApp();
    const response = await request(app).get('/api/cases/CASE-1001').query({ requesterId: 'agent-ajay' });

    expect(response.status).toBe(200);
    expect(response.body.caseId).toBe('CASE-1001');
    expect(Array.isArray(response.body.roster)).toBe(true);
  });

  it('rejects case roster when requester is not assigned and no admin override', async () => {
    const app = createApp();
    const response = await request(app).get('/api/cases/CASE-2001').query({ requesterId: 'agent-ajay' });

    expect(response.status).toBe(403);
  });

  it('allows admin override for unassigned requester when token matches', async () => {
    process.env.ADMIN_OVERRIDE_TOKEN = 'secret-token';

    const app = createApp();
    const response = await request(app).get('/api/cases/CASE-2001').query({
      requesterId: 'agent-ajay',
      adminOverride: 'true',
      adminToken: 'secret-token'
    });

    expect(response.status).toBe(200);
    expect(response.body.adminOverride).toBe(true);
    expect(response.body.caseId).toBe('CASE-2001');
  });
});

describe('POST /api/connect/recording', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('rejects invalid recording action', async () => {
    const app = createApp();
    const response = await request(app).post('/api/connect/recording').send({
      action: 'invalid',
      contactId: 'abc'
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('action is required');
  });

  it('requires contact identifier', async () => {
    const app = createApp();
    const response = await request(app).post('/api/connect/recording').send({
      action: 'start'
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('contactId is required');
  });

  it('requires connect instance configuration', async () => {
    delete process.env.CONNECT_INSTANCE_ID;
    delete process.env.CONNECT_REGION;

    const app = createApp();
    const response = await request(app).post('/api/connect/recording').send({
      action: 'start',
      contactId: 'contact-123',
      initialContactId: 'contact-123'
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('CONNECT_INSTANCE_ID and CONNECT_REGION');
  });
});

describe('POST /api/connect/agent/ready', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('requires agent identifier payload', async () => {
    process.env.CONNECT_INSTANCE_ID = 'instance-123';
    process.env.CONNECT_REGION = 'us-east-1';

    const app = createApp();
    const response = await request(app).post('/api/connect/agent/ready').send({});

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('agentId or agentArn is required');
  });

  it('requires connect configuration on backend', async () => {
    delete process.env.CONNECT_INSTANCE_ID;
    delete process.env.CONNECT_REGION;

    const app = createApp();
    const response = await request(app).post('/api/connect/agent/ready').send({
      agentId: 'agent-123'
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('CONNECT_INSTANCE_ID and CONNECT_REGION');
  });
});

describe('POST /api/connect/agent/status', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('requires agent identifier payload', async () => {
    process.env.CONNECT_INSTANCE_ID = 'instance-123';
    process.env.CONNECT_REGION = 'us-east-1';

    const app = createApp();
    const response = await request(app).post('/api/connect/agent/status').send({});

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('agentId or agentArn is required');
  });

  it('requires connect configuration on backend', async () => {
    delete process.env.CONNECT_INSTANCE_ID;
    delete process.env.CONNECT_REGION;

    const app = createApp();
    const response = await request(app).post('/api/connect/agent/status').send({
      agentId: 'agent-123'
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('CONNECT_INSTANCE_ID and CONNECT_REGION');
  });
});

describe('POST /api/cases/:caseId/validate', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('allows start-call for assigned requester on open conference-enabled case', async () => {
    const app = createApp();
    const response = await request(app)
      .post('/api/cases/CASE-1001/validate')
      .query({ requesterId: 'agent-ajay' })
      .send({ action: 'start-call' });

    expect(response.status).toBe(200);
    expect(response.body.allowed).toBe(true);
  });

  it('blocks add-participant for bridge anchor participant', async () => {
    const app = createApp();
    const response = await request(app)
      .post('/api/cases/CASE-1001/validate')
      .query({ requesterId: 'agent-ajay' })
      .send({ action: 'add-participant', participantId: 'p1' });

    expect(response.status).toBe(409);
    expect(response.body.error).toContain('bridge anchor');
  });

  it('blocks interactions for unassigned requester without admin override', async () => {
    const app = createApp();
    const response = await request(app)
      .post('/api/cases/CASE-2001/validate')
      .query({ requesterId: 'agent-ajay' })
      .send({ action: 'start-call' });

    expect(response.status).toBe(403);
  });
});