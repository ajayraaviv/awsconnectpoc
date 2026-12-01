import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BrowserRouter } from 'react-router-dom';

import App from './App';

describe('App', () => {
  it('renders the app heading', () => {
    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input);

      if (url.endsWith('/api/health')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            service: 'backend',
            timestamp: new Date().toISOString()
          })
        } as Response;
      }

      if (url.endsWith('/api/connect/config')) {
        return {
          ok: true,
          json: async () => ({
            ccpUrl: 'https://example.awsapps.com/connect/ccp-v2',
            loginPopup: true,
            region: 'us-east-1',
            softphone: true
          })
        } as Response;
      }

      return {
        ok: false,
        status: 404,
        json: async () => ({})
      } as Response;
    });

    render(
      <BrowserRouter>
        <App />
      </BrowserRouter>
    );

    expect(screen.getByRole('heading', { name: 'AwsConnect' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cases' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'CCP' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Calls' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Config' })).toBeInTheDocument();
  });
});
