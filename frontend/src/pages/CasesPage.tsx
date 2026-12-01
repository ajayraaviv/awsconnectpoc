import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { buildApiUrl } from '../lib/api';
import { CaseSummary } from '../types';

type CasesPageProps = {
  requesterId: string;
  adminOverride: boolean;
  adminToken: string;
};

function CasesPage({
  requesterId,
  adminOverride,
  adminToken
}: CasesPageProps) {
  const navigate = useNavigate();
  const [caseLookupId, setCaseLookupId] = useState('');
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [loadingCases, setLoadingCases] = useState(false);
  const [casesError, setCasesError] = useState<string | null>(null);
  const [caseFilterText, setCaseFilterText] = useState('');
  const [scheduleDate, setScheduleDate] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
  });

  const queryString = useMemo(() => {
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

    return params.toString();
  }, [adminOverride, adminToken, requesterId]);

  const goToCase = useCallback(
    (caseId: string) => {
      const normalized = caseId.trim().toUpperCase();
      if (!normalized) {
        return;
      }

      navigate(`/calls/${encodeURIComponent(normalized)}`);
    },
    [navigate]
  );

  const loadCases = useCallback(async () => {
    setLoadingCases(true);
    setCasesError(null);

    try {
      const response = await fetch(`${buildApiUrl('/cases')}?${queryString}`);
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        const error = typeof payload?.error === 'string' ? payload.error : `Failed with status ${response.status}`;
        throw new Error(error);
      }

      const payload = (await response.json()) as { cases: CaseSummary[] };
      setCases(payload.cases);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown case loading error';
      setCasesError(message);
      setCases([]);
    } finally {
      setLoadingCases(false);
    }
  }, [queryString]);

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  const filteredScheduledCases = useMemo(() => {
    const baseDate = new Date(`${scheduleDate}T00:00:00`);
    const selectedDateKey = `${baseDate.getFullYear()}-${baseDate.getMonth()}-${baseDate.getDate()}`;
    const normalizedFilter = caseFilterText.trim().toLowerCase();

    return cases
      .map((caseItem, index) => {
        if (normalizedFilter) {
          const searchableText = `${caseItem.title} ${caseItem.status} ${caseItem.caseId}`.toLowerCase();
          if (!searchableText.includes(normalizedFilter)) {
            return null;
          }
        }

        const slotStart = new Date(baseDate);
        slotStart.setHours(index, 0, 0, 0);
        const slotEnd = new Date(slotStart.getTime() + 45 * 60 * 1000);

        const slotDateKey = `${slotStart.getFullYear()}-${slotStart.getMonth()}-${slotStart.getDate()}`;
        if (slotDateKey !== selectedDateKey) {
          return null;
        }

        return {
          caseItem,
          slotStart,
          slotEnd
        };
      })
      .filter((value): value is { caseItem: CaseSummary; slotStart: Date; slotEnd: Date } => Boolean(value));
  }, [caseFilterText, cases, scheduleDate]);

  const formatTimeLabel = useCallback((value: Date) => {
    return value.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });
  }, []);

  return (
    <>
      <section className="card">
        <div className="filters-header">
          <h2>Filters</h2>
          <label className="schedule-filter-item schedule-filter-date">
            Date
            <input
              type="date"
              value={scheduleDate}
              onChange={(event) => setScheduleDate(event.target.value)}
            />
          </label>
        </div>
        <p>Filter cases by subject, or case id.</p>
        <div className="form-row">
          <input
            type="text"
            placeholder="Filter cases"
            value={caseFilterText}
            onChange={(event) => setCaseFilterText(event.target.value)}
          />
          <button type="button" onClick={() => loadCases()} disabled={loadingCases}>
            {loadingCases ? 'Loading...' : 'Reload list'}
          </button>
        </div>
        {casesError ? <p className="error">{casesError}</p> : null}
      </section>

      <section className="card">
        <h2>Case list</h2>
        {filteredScheduledCases.length === 0 ? <p>No scheduled cases for selected date.</p> : null}
        <ul className="case-list">
          {filteredScheduledCases.map(({ caseItem, slotStart, slotEnd }) => (
            <li className="case-list-item" key={caseItem.caseId}>
              <div className="case-content">
                <h3>{caseItem.title}</h3>
                <p className="case-meta">
                  {formatTimeLabel(slotStart)} - {formatTimeLabel(slotEnd)}
                </p>
                <p className="case-meta">Status: {caseItem.status}</p>
              </div>
              <div className="case-actions case-actions-right">
                <button
                  type="button"
                  className={caseItem.conferenceEnabled ? 'action-primary' : 'action-secondary'}
                  onClick={() => goToCase(caseItem.caseId)}
                  title={`${caseItem.caseId} · ${caseItem.conferenceEnabled ? 'Conference enabled' : 'Conference disabled'}`}
                >
                  Open
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

export default CasesPage;
