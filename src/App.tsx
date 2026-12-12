import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Calendar, CheckCircle2, X } from 'lucide-react';
import { Header } from './components/Header';
import { Navigation, NavTab } from './components/Navigation';
import { KpiCards } from './components/KpiCards';
import { CollaboratorPerformance } from './components/CollaboratorPerformance';
import { DemandsTable } from './components/DemandsTable';
import { ChartsPanel } from './components/ChartsPanel';
import { FooterCards } from './components/FooterCards';
import { DataEntryTab } from './components/DataEntryTab';
import { DemandModal } from './components/DemandModal';
import { LoginScreen } from './components/LoginScreen';
import { CollaboratorsTab } from './components/CollaboratorsTab';
import { CollaboratorModal, ModalFunctionItem } from './components/CollaboratorModal';
import { CollaboratorProfileTab } from './components/CollaboratorProfileTab';
import { CompletedActivitiesTab } from './components/CompletedActivitiesTab';
import { ComodatoTab } from './components/ComodatoTab';
import { ClientsTab } from './components/ClientsTab';
import {
  AppState,
  ClientRecord,
  Collaborator,
  ComodatoRecord,
  CompletedActivityLog,
  Demand,
  DashboardTexts,
  PriorityKey,
  StatusKey,
  UserSession,
} from './types';
import { loadState, saveState, getSeedData } from './data';
import {
  exportComodatosToCSV,
  exportToCSV,
  isDailyFrequency,
  isHiddenUntilNextReset,
  isRepeatableDemand,
  getTodayYYYYMMDD,
  calculateDuration,
  calculateDurationMinutes,
  formatDate,
} from './utils';
import {
  clearAllClientsFS,
  clearAllComodatosFS,
  clearAllCompletedLogsFS,
  createCollaboratorFS,
  createDemandFS,
  deleteClientFS,
  deleteCollaboratorAndShiftDemandsFS,
  deleteComodatoFS,
  deleteCompletedLogFS,
  deleteDemandFS,
  ensureWorkspaceInitialized,
  importClientsBatchFS,
  replaceWorkspaceStateFS,
  resetExpiredDemandsFS,
  sanitizeId,
  saveDashboardTextsFS,
  subscribeWorkspaceData,
  syncColabDemandsBatchFS,
  updateCollaboratorFS,
  updateDemandFS,
  upsertClientFS,
  upsertComodatoFS,
  upsertCompletedLogFS,
} from './services/firestoreService';

const WORKSPACE_OWNER_ID = 'painel-fin-v1';

function hashString36(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function syncDemandToLogs(
  prevLogs: CompletedActivityLog[] | undefined,
  demand: Demand,
  collaborators: Collaborator[]
): {
  logs: CompletedActivityLog[];
  upsertedLog: CompletedActivityLog | null;
  removedLogId: string | null;
} {
  const logs = [...(prevLogs || [])];
  if (isRepeatableDemand(demand)) {
    return { logs, upsertedLog: null, removedLogId: null };
  }
  const today = getTodayYYYYMMDD();
  const dateStr =
    demand.dataConclusao ||
    (demand.concluidoEm ? demand.concluidoEm.slice(0, 10) : today);

  const matchIdx = logs.findIndex(
    (l) =>
      l.demandId === demand.id &&
      (isHiddenUntilNextReset(l.concluidoEm) ||
        (!l.concluidoEm && l.dataConclusao === dateStr))
  );

  if (demand.s === 'conc') {
    const colab = collaborators[demand.c];
    const hInicio = demand.horaInicio || '08:00';
    const hFim = demand.horaFim || '12:00';
    const existing = matchIdx >= 0 ? logs[matchIdx] : undefined;

    const entry: CompletedActivityLog = {
      id: existing?.id || sanitizeId(`log-${demand.id}-${dateStr}`, 'log'),
      demandId: demand.id,
      colabIndex: demand.c,
      colabName: colab?.n || existing?.colabName || 'Colaborador',
      colabColor: colab?.c || existing?.colabColor || '#1e7fd8',
      atividade: demand.a,
      frequencia: demand.f || 'Diária',
      prioridade: (demand.pr || 'med') as PriorityKey,
      horaInicio: hInicio,
      horaFim: hFim,
      duracao: calculateDuration(hInicio, hFim),
      duracaoMinutos: calculateDurationMinutes(hInicio, hFim),
      dataConclusao: dateStr,
      concluidoEm:
        demand.concluidoEm || existing?.concluidoEm || new Date().toISOString(),
      obs: demand.obs || '',
    };

    if (matchIdx >= 0) {
      logs[matchIdx] = entry;
    } else {
      logs.unshift(entry);
    }
    return { logs, upsertedLog: entry, removedLogId: null };
  } else {
    const removedLogId = matchIdx >= 0 ? logs[matchIdx].id : null;
    if (matchIdx >= 0) {
      logs.splice(matchIdx, 1);
    }
    return { logs, upsertedLog: null, removedLogId };
  }
}

export default function App() {
  const [session, setSession] = useState<UserSession | null>(() => {
    try {
      const raw =
        localStorage.getItem('painel_fin_session') ||
        sessionStorage.getItem('painel_fin_session');
      if (raw) {
        const parsed = JSON.parse(raw) as UserSession;
        const parsedLower = parsed?.name?.trim().toLowerCase();
        if (parsed && parsed.role === 'comodato' && parsedLower === 'paulo') {
          return { name: 'Paulo', role: 'colab' };
        }
        if (parsed && parsedLower === 'monitoramento' && parsed.role !== 'comodato') {
          return { name: 'Monitoramento', role: 'comodato' };
        }
        return parsed;
      }
      if (
        localStorage.getItem('painel_fin_logged_in') === 'true' ||
        sessionStorage.getItem('painel_fin_logged_in') === 'true'
      ) {
        const name = localStorage.getItem('painel_fin_user') || 'Alisson';
        const lower = name.trim().toLowerCase();
        return {
          name,
          role:
            lower === 'alisson'
              ? 'manager'
              : lower === 'alecya' || lower === 'monitoramento'
              ? 'comodato'
              : 'colab',
        };
      }
      return null;
    } catch {
      return null;
    }
  });

  const [asyncError, setAsyncError] = useState<Error | null>(null);
  const [workspaceOwnerUid, setWorkspaceOwnerUid] = useState<string>(WORKSPACE_OWNER_ID);
  const [memberUids, setMemberUids] = useState<string[]>([WORKSPACE_OWNER_ID]);

  const [state, setState] = useState<AppState>(() => loadState());
  const stateRef = useRef(state);
  stateRef.current = state;

  const [activeTab, setActiveTab] = useState<NavTab>('dash');
  const [activeColabProfileIndex, setActiveColabProfileIndex] = useState<number>(0);
  const [statusFilter, setStatusFilter] = useState<StatusKey | 'all'>('all');
  const [selectedColabIndex, setSelectedColabIndex] = useState<number | null>(null);
  const [selectedDashDate, setSelectedDashDate] = useState<string | null>(null);

  // Demand Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [demandToEdit, setDemandToEdit] = useState<Demand | null>(null);
  const [initialDemandColabIndex, setInitialDemandColabIndex] = useState<
    number | undefined
  >(undefined);

  // Collaborator Modal state
  const [isColabModalOpen, setIsColabModalOpen] = useState(false);
  const [colabToEdit, setColabToEdit] = useState<{
    index: number;
    data: Collaborator;
  } | null>(null);

  // Debounce timers for inline typing inputs
  const textDebounceRef = useRef<number | null>(null);
  const colabDebounceRef = useRef<Record<string, number>>({});
  const demandDebounceRef = useRef<Record<string, number>>({});
  const obsDebounceRef = useRef<Record<string, number>>({});
  const hasDemandsHydratedRef = useRef(false);

  // Dark mode
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('theme-mode');
      if (stored) return stored === 'dark';
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('theme-mode', darkMode ? 'dark' : 'light');
    } catch {}
    if (darkMode) {
      document.documentElement.classList.add('dark');
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
    }
  }, [darkMode]);

  // Initialize & subscribe to all Firestore collections in real time
  useEffect(() => {
    let active = true;
    let unsub: (() => void) | undefined;

    ensureWorkspaceInitialized(WORKSPACE_OWNER_ID, stateRef.current)
      .then(() => {
        if (!active) return;
        unsub = subscribeWorkspaceData(WORKSPACE_OWNER_ID, {
          onSettings: (texts, ownerUid, members) => {
            setWorkspaceOwnerUid(ownerUid || WORKSPACE_OWNER_ID);
            setMemberUids(members.length > 0 ? members : [WORKSPACE_OWNER_ID]);
            if (textDebounceRef.current !== null) return;
            setState((prev) => {
              const next = { ...prev, t: texts };
              saveState(next);
              return next;
            });
          },
          onCollaborators: (cs) => {
            setState((prev) => {
              const prevById = new Map(prev.cs.map((c) => [c.id, c]));
              const mergedCs = cs.map((remote) => {
                if (colabDebounceRef.current[remote.id]) {
                  const local = prevById.get(remote.id);
                  if (local) {
                    return { ...remote, n: local.n, d: local.d, c: local.c };
                  }
                }
                return remote;
              });
              const next = { ...prev, cs: mergedCs };
              saveState(next);
              return next;
            });
          },
          onDemands: (ds) => {
            hasDemandsHydratedRef.current = true;
            setState((prev) => {
              const prevById = new Map(prev.ds.map((d) => [d.id, d]));
              const mergedDs = ds.map((remote) => {
                const local = prevById.get(remote.id);
                if (!local) return remote;
                const hasActivityDebounce = Boolean(demandDebounceRef.current[remote.id]);
                const hasObsDebounce = Boolean(obsDebounceRef.current[remote.id]);
                if (hasActivityDebounce || hasObsDebounce) {
                  return {
                    ...remote,
                    ...(hasActivityDebounce ? { a: local.a } : {}),
                    ...(hasObsDebounce ? { obs: local.obs } : {}),
                  };
                }
                return remote;
              });
              const next = { ...prev, ds: mergedDs };
              saveState(next);
              return next;
            });
          },
          onCompletedLogs: (logs) => {
            setState((prev) => {
              const next = { ...prev, logs };
              saveState(next);
              return next;
            });
          },
          onComodatos: (comodatos) => {
            setState((prev) => {
              const next = { ...prev, comodatos };
              saveState(next);
              return next;
            });
          },
          onClients: (clients) => {
            setState((prev) => {
              const next = { ...prev, clients };
              saveState(next);
              return next;
            });
          },
          onError: (err) => {
            setAsyncError(err);
          },
        });
      })
      .catch((err) => {
        setAsyncError(err instanceof Error ? err : new Error(String(err)));
      });

    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, []);

  const effectiveOwnerUid = workspaceOwnerUid || WORKSPACE_OWNER_ID;
  const effectiveMemberUids = useMemo(() => {
    const set = new Set<string>(memberUids);
    set.add(effectiveOwnerUid);
    return Array.from(set);
  }, [memberUids, effectiveOwnerUid]);

  // Automatic daily reset at 07:00 AM synced to Firestore
  useEffect(() => {
    const checkDailyReset = () => {
      if (!hasDemandsHydratedRef.current) return;
      const now = new Date();
      const prev = stateRef.current;
      const expiredDemands = prev.ds.filter(
        (d) => Boolean(d.concluidoEm) && !isHiddenUntilNextReset(d.concluidoEm, now)
      );
      if (expiredDemands.length === 0) return;

      let nextLogs = prev.logs || [];
      const createdLogs: CompletedActivityLog[] = [];
      const nextDs = prev.ds.map((d) => {
        if (d.concluidoEm && !isHiddenUntilNextReset(d.concluidoEm, now)) {
          const synced = syncDemandToLogs(nextLogs, d, prev.cs);
          nextLogs = synced.logs;
          if (synced.upsertedLog) createdLogs.push(synced.upsertedLog);
          return {
            ...d,
            s: 'nao' as StatusKey,
            obs: '',
            concluidoEm: '',
            dataConclusao: '',
          };
        }
        return d;
      });

      const nextState = { ...prev, ds: nextDs, logs: nextLogs };
      setState(nextState);
      saveState(nextState);

      resetExpiredDemandsFS(
        expiredDemands,
        createdLogs,
        effectiveOwnerUid,
        effectiveMemberUids
      ).catch((err) => setAsyncError(err instanceof Error ? err : new Error(String(err))));
    };

    const timer = setInterval(checkDailyReset, 30000);
    return () => clearInterval(timer);
  }, [effectiveOwnerUid, effectiveMemberUids]);

  const dashDemands = useMemo<Demand[]>(() => {
    if (!selectedDashDate) return [];

    if (selectedDashDate === 'all') {
      const allLogsSorted = [...(state.logs || [])].sort((a, b) => {
        const dateCmp = (b.dataConclusao || '').localeCompare(a.dataConclusao || '');
        if (dateCmp !== 0) return dateCmp;
        return (b.concluidoEm || '').localeCompare(a.concluidoEm || '');
      });

      return allLogsSorted.map((log) => {
        const resolvedColabIndex = state.cs.findIndex((c) => c.n === log.colabName);
        return {
          id: log.id,
          c: resolvedColabIndex >= 0 ? resolvedColabIndex : log.colabIndex,
          a: log.atividade,
          f: log.frequencia || 'Diária',
          p: isDailyFrequency(log.frequencia) ? '' : log.dataConclusao,
          s: 'conc' as StatusKey,
          pr: log.prioridade || 'med',
          horaInicio: log.horaInicio,
          horaFim: log.horaFim,
          obs: log.obs || '',
          dataConclusao: log.dataConclusao,
          concluidoEm: log.concluidoEm,
        };
      });
    }

    const logsForDate = (state.logs || []).filter(
      (l) => l.dataConclusao === selectedDashDate
    );
    const loggedDemandIds = new Set(logsForDate.map((l) => l.demandId));

    const mappedFromLogs: Demand[] = logsForDate.map((log) => {
      const resolvedColabIndex = state.cs.findIndex((c) => c.n === log.colabName);
      return {
        id: log.demandId || log.id,
        c: resolvedColabIndex >= 0 ? resolvedColabIndex : log.colabIndex,
        a: log.atividade,
        f: log.frequencia || 'Diária',
        p: isDailyFrequency(log.frequencia) ? '' : selectedDashDate,
        s: 'conc' as StatusKey,
        pr: log.prioridade || 'med',
        horaInicio: log.horaInicio,
        horaFim: log.horaFim,
        obs: log.obs || '',
        dataConclusao: log.dataConclusao,
        concluidoEm: log.concluidoEm,
      };
    });

    if (selectedDashDate === getTodayYYYYMMDD()) {
      const remainingToday = state.ds.filter((d) => !loggedDemandIds.has(d.id));
      return [...mappedFromLogs, ...remainingToday];
    }

    return mappedFromLogs;
  }, [selectedDashDate, state.ds, state.logs, state.cs]);

  // Bubble async Firestore permission/network errors to ErrorBoundary
  if (asyncError) {
    throw asyncError;
  }

  const runFS = (promise: Promise<unknown>) => {
    promise.catch((err) => {
      setAsyncError(err instanceof Error ? err : new Error(String(err)));
    });
  };

  // Save changes locally & return next state
  const updateState = (updater: (prev: AppState) => AppState): AppState => {
    const next = updater(stateRef.current);
    setState(next);
    saveState(next);
    return next;
  };

  // Status toggle from table
  const handleUpdateDemandStatus = (demandId: string, status: StatusKey) => {
    let targetUpdated: Demand | null = null;
    let syncResult: ReturnType<typeof syncDemandToLogs> | null = null;

    updateState((prev) => {
      let nextLogs = prev.logs || [];
      const nextDs = prev.ds.map((d) => {
        if (d.id !== demandId) return d;
        const updated: Demand = {
          ...d,
          s: status,
          dataConclusao: status === 'conc' ? d.dataConclusao || getTodayYYYYMMDD() : '',
          ...(status !== 'conc' ? { concluidoEm: '' } : {}),
        };
        targetUpdated = updated;
        syncResult = syncDemandToLogs(nextLogs, updated, prev.cs);
        nextLogs = syncResult.logs;
        return updated;
      });
      return {
        ...prev,
        ds: nextDs,
        logs: nextLogs,
      };
    });

    const resolvedSync = syncResult as ReturnType<typeof syncDemandToLogs> | null;
    if (targetUpdated) {
      const updated = targetUpdated as Demand;
      runFS(
        updateDemandFS(updated.id, {
          s: updated.s,
          dataConclusao: updated.dataConclusao || '',
          concluidoEm: updated.concluidoEm || '',
        })
      );
      if (resolvedSync?.upsertedLog) {
        runFS(upsertCompletedLogFS(resolvedSync.upsertedLog, effectiveOwnerUid, effectiveMemberUids));
      } else if (resolvedSync?.removedLogId) {
        runFS(deleteCompletedLogFS(resolvedSync.removedLogId));
      }
    }
  };

  // Update demand fields (e.g. horaInicio, horaFim, obs, concluidoEm, etc.)
  const handleUpdateDemandFields = (demandId: string, updates: Partial<Demand>) => {
    let targetUpdated: Demand | null = null;
    let syncResult: ReturnType<typeof syncDemandToLogs> | null = null;

    updateState((prev) => {
      let nextLogs = prev.logs || [];
      const nextDs = prev.ds.map((d) => {
        if (d.id !== demandId) return d;
        const updated: Demand = { ...d, ...updates };
        targetUpdated = updated;
        if (
          updated.s === 'conc' ||
          updates.s !== undefined ||
          updates.concluidoEm !== undefined ||
          updates.obs !== undefined ||
          updates.horaInicio !== undefined ||
          updates.horaFim !== undefined
        ) {
          syncResult = syncDemandToLogs(nextLogs, updated, prev.cs);
          nextLogs = syncResult.logs;
        }
        return updated;
      });
      return {
        ...prev,
        ds: nextDs,
        logs: nextLogs,
      };
    });

    const resolvedSync = syncResult as ReturnType<typeof syncDemandToLogs> | null;
    if (targetUpdated) {
      const updated = targetUpdated as Demand;
      const updateKeys = Object.keys(updates);
      const isObsOnly = updateKeys.length === 1 && updates.obs !== undefined;

      if (isObsOnly) {
        if (obsDebounceRef.current[demandId]) {
          window.clearTimeout(obsDebounceRef.current[demandId]);
        }
        obsDebounceRef.current[demandId] = window.setTimeout(() => {
          delete obsDebounceRef.current[demandId];
          runFS(updateDemandFS(demandId, { obs: updated.obs || '' }));
          if (resolvedSync?.upsertedLog) {
            runFS(upsertCompletedLogFS(resolvedSync.upsertedLog, effectiveOwnerUid, effectiveMemberUids));
          }
        }, 350);
      } else {
        const patch: Partial<Demand> = { ...updates };
        if (obsDebounceRef.current[demandId]) {
          window.clearTimeout(obsDebounceRef.current[demandId]);
          delete obsDebounceRef.current[demandId];
          patch.obs = updated.obs || '';
        }
        runFS(updateDemandFS(demandId, patch));
        if (resolvedSync?.upsertedLog) {
          runFS(upsertCompletedLogFS(resolvedSync.upsertedLog, effectiveOwnerUid, effectiveMemberUids));
        } else if (resolvedSync?.removedLogId) {
          runFS(deleteCompletedLogFS(resolvedSync.removedLogId));
        }
      }
    }
  };

  // Finalize demand via "Concluído" button: repeatable activities log a new execution and stay open for the next one
  const handleCompleteDemand = (demandId: string) => {
    const target = stateRef.current.ds.find((d) => d.id === demandId);
    if (!target) return;

    if (!isRepeatableDemand(target)) {
      handleUpdateDemandFields(demandId, {
        s: 'conc' as StatusKey,
        concluidoEm: new Date().toISOString(),
        dataConclusao: target.dataConclusao || getTodayYYYYMMDD(),
      });
      return;
    }

    if (obsDebounceRef.current[demandId]) {
      window.clearTimeout(obsDebounceRef.current[demandId]);
      delete obsDebounceRef.current[demandId];
    }

    const today = getTodayYYYYMMDD();
    const nowIso = new Date().toISOString();
    const hInicio = target.horaInicio || '08:00';
    const hFim = target.horaFim || '12:00';
    const colab = stateRef.current.cs[target.c];

    const entry: CompletedActivityLog = {
      id: sanitizeId(
        `log-${target.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        'log'
      ),
      demandId: target.id,
      colabIndex: target.c,
      colabName: colab?.n || 'Colaborador',
      colabColor: colab?.c || '#1e7fd8',
      atividade: target.a,
      frequencia: target.f || 'Diária',
      prioridade: (target.pr || 'med') as PriorityKey,
      horaInicio: hInicio,
      horaFim: hFim,
      duracao: calculateDuration(hInicio, hFim),
      duracaoMinutos: calculateDurationMinutes(hInicio, hFim),
      dataConclusao: today,
      concluidoEm: nowIso,
      obs: target.obs || '',
    };

    updateState((prev) => ({
      ...prev,
      ds: prev.ds.map((d) =>
        d.id === demandId
          ? {
              ...d,
              s: 'nao' as StatusKey,
              obs: '',
              concluidoEm: '',
              dataConclusao: '',
            }
          : d
      ),
      logs: [entry, ...(prev.logs || [])],
    }));

    runFS(
      updateDemandFS(demandId, {
        s: 'nao',
        obs: '',
        concluidoEm: '',
        dataConclusao: '',
      })
    );
    runFS(upsertCompletedLogFS(entry, effectiveOwnerUid, effectiveMemberUids));
  };

  // Text updates (debounced write to Firestore)
  const handleUpdateText = (key: keyof DashboardTexts, value: string) => {
    const nextState = updateState((prev) => ({
      ...prev,
      t: { ...prev.t, [key]: value },
    }));

    if (textDebounceRef.current) {
      window.clearTimeout(textDebounceRef.current);
    }
    textDebounceRef.current = window.setTimeout(() => {
      textDebounceRef.current = null;
      runFS(saveDashboardTextsFS(nextState.t, effectiveOwnerUid, effectiveMemberUids));
    }, 350);
  };

  // Collaborator management
  const handleAddCollaborator = () => {
    const newColab: Collaborator = {
      id: sanitizeId(`colab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, 'colab'),
      n: 'Novo colaborador',
      d: 'Atividades e responsabilidades',
      c: '#1e7fd8',
      jornadaStatus: 'nao_iniciada',
      jornadaInicio: '',
      jornadaFim: '',
      jornadaData: '',
    };
    const nextState = updateState((prev) => ({
      ...prev,
      cs: [...prev.cs, newColab],
    }));
    runFS(
      createCollaboratorFS(
        newColab,
        nextState.cs.length - 1,
        effectiveOwnerUid,
        effectiveMemberUids
      )
    );
  };

  const handleUpdateCollaborator = (
    index: number,
    field: keyof Collaborator,
    value: string
  ) => {
    const target = stateRef.current.cs[index];
    updateState((prev) => {
      const newCs = [...prev.cs];
      if (newCs[index]) {
        newCs[index] = { ...newCs[index], [field]: value };
      }
      return { ...prev, cs: newCs };
    });

    if (target) {
      if (colabDebounceRef.current[target.id]) {
        window.clearTimeout(colabDebounceRef.current[target.id]);
      }
      colabDebounceRef.current[target.id] = window.setTimeout(() => {
        delete colabDebounceRef.current[target.id];
        runFS(updateCollaboratorFS(target.id, { [field]: value } as Partial<Collaborator>));
      }, 350);
    }
  };

  const handleUpdateCollaboratorJornada = (
    index: number,
    updates: Partial<Collaborator>
  ) => {
    const target = stateRef.current.cs[index];
    updateState((prev) => {
      const newCs = [...prev.cs];
      if (newCs[index]) {
        newCs[index] = { ...newCs[index], ...updates };
      }
      return { ...prev, cs: newCs };
    });

    if (target) {
      runFS(updateCollaboratorFS(target.id, updates));
    }
  };

  const handleDeleteCollaborator = (index: number) => {
    if (
      !window.confirm(
        'Tem certeza que deseja remover este colaborador e suas demandas associadas?'
      )
    ) {
      return;
    }
    const prevSnapshot = stateRef.current;
    const deletedColab = prevSnapshot.cs[index];

    const nextState = updateState((prev) => {
      const filteredDs = prev.ds
        .filter((d) => d.c !== index)
        .map((d) => (d.c > index ? { ...d, c: d.c - 1 } : d));
      const newCs = prev.cs.filter((_, idx) => idx !== index);
      return {
        ...prev,
        cs: newCs,
        ds: filteredDs,
      };
    });

    if (selectedColabIndex === index) {
      setSelectedColabIndex(null);
    }

    if (deletedColab) {
      runFS(
        deleteCollaboratorAndShiftDemandsFS(
          deletedColab.id,
          index,
          nextState.cs,
          prevSnapshot.ds
        )
      );
    }
  };

  // Demand management
  const handleAddDemand = () => {
    if (stateRef.current.cs.length === 0) {
      alert('Cadastre um colaborador primeiro.');
      return;
    }
    const newDemand: Demand = {
      id: sanitizeId(`dem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, 'dem'),
      c: 0,
      a: 'Nova demanda',
      f: 'Diária',
      p: '',
      s: 'nao',
      pr: 'med',
      horaInicio: '08:00',
      horaFim: '12:00',
      obs: '',
      concluidoEm: '',
      dataConclusao: '',
    };
    updateState((prev) => ({
      ...prev,
      ds: [...prev.ds, newDemand],
    }));

    runFS(createDemandFS(newDemand, effectiveOwnerUid, effectiveMemberUids));
  };

  const handleUpdateDemand = (index: number, field: keyof Demand, value: any) => {
    let targetUpdated: Demand | null = null;
    let syncResult: ReturnType<typeof syncDemandToLogs> | null = null;

    updateState((prev) => {
      const newDs = [...prev.ds];
      const existing = newDs[index];
      if (!existing) return prev;
      const updated = { ...existing, [field]: value };
      if (field === 's' && value === 'conc' && !updated.dataConclusao) {
        updated.dataConclusao = getTodayYYYYMMDD();
      }
      newDs[index] = updated;
      targetUpdated = updated;
      if (updated.s === 'conc' || field === 's') {
        syncResult = syncDemandToLogs(prev.logs, updated, prev.cs);
      }
      return {
        ...prev,
        ds: newDs,
        logs: syncResult ? syncResult.logs : prev.logs,
      };
    });

    const resolvedSync = syncResult as ReturnType<typeof syncDemandToLogs> | null;
    if (targetUpdated) {
      const updated = targetUpdated as Demand;
      const patch: Partial<Demand> = { [field]: value };
      if (field === 's' && value === 'conc') {
        patch.dataConclusao = updated.dataConclusao;
      }

      if (field === 'a') {
        if (demandDebounceRef.current[updated.id]) {
          window.clearTimeout(demandDebounceRef.current[updated.id]);
        }
        demandDebounceRef.current[updated.id] = window.setTimeout(() => {
          delete demandDebounceRef.current[updated.id];
          runFS(updateDemandFS(updated.id, patch));
        }, 350);
      } else {
        runFS(updateDemandFS(updated.id, patch));
      }

      if (resolvedSync?.upsertedLog) {
        runFS(upsertCompletedLogFS(resolvedSync.upsertedLog, effectiveOwnerUid, effectiveMemberUids));
      } else if (resolvedSync?.removedLogId) {
        runFS(deleteCompletedLogFS(resolvedSync.removedLogId));
      }
    }
  };

  const handleDeleteDemand = (indexOrId: number | string) => {
    const target =
      typeof indexOrId === 'number'
        ? stateRef.current.ds[indexOrId]
        : stateRef.current.ds.find((d) => d.id === indexOrId);

    updateState((prev) => ({
      ...prev,
      ds:
        typeof indexOrId === 'number'
          ? prev.ds.filter((_, idx) => idx !== indexOrId)
          : prev.ds.filter((d) => d.id !== indexOrId),
    }));

    if (target) {
      runFS(deleteDemandFS(target.id));
    }
  };

  const handleDeleteLog = (logId: string) => {
    updateState((prev) => ({
      ...prev,
      logs: (prev.logs || []).filter((l) => l.id !== logId),
    }));
    runFS(deleteCompletedLogFS(logId));
  };

  const handleClearLogs = () => {
    if (
      window.confirm(
        'Tem certeza de que deseja apagar todo o histórico de atividades realizadas?'
      )
    ) {
      const logIds = (stateRef.current.logs || []).map((l) => l.id);
      updateState((prev) => ({
        ...prev,
        logs: [],
      }));

      if (logIds.length > 0) {
        runFS(clearAllCompletedLogsFS(logIds));
      }
    }
  };

  // Comodato management
  const handleSaveComodato = (
    data: Omit<ComodatoRecord, 'id' | 'criadoEm'>,
    editId?: string
  ) => {
    if (session?.role === 'comodato') return;
    let savedRecord: ComodatoRecord | null = null;
    let isUpdate = false;

    updateState((prev) => {
      const current = prev.comodatos || [];

      if (editId) {
        isUpdate = true;
        const next = current.map((rec) => {
          if (rec.id === editId) {
            savedRecord = { ...rec, ...data };
            return savedRecord;
          }
          return rec;
        });
        return { ...prev, comodatos: next };
      }

      const newRecord: ComodatoRecord = {
        ...data,
        id: sanitizeId(
          `com-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          'com'
        ),
        criadoEm: new Date().toISOString(),
      };
      savedRecord = newRecord;
      return {
        ...prev,
        comodatos: [newRecord, ...current],
      };
    });

    if (savedRecord) {
      runFS(
        upsertComodatoFS(
          savedRecord,
          effectiveOwnerUid,
          effectiveMemberUids,
          isUpdate
        )
      );
    }
  };

  const handleDeleteComodato = (id: string) => {
    if (!session || session.role !== 'manager') return;
    updateState((prev) => ({
      ...prev,
      comodatos: (prev.comodatos || []).filter((r) => r.id !== id),
    }));
    runFS(deleteComodatoFS(id));
  };

  const handleClearComodatos = () => {
    if (!session || session.role !== 'manager') return;
    if (
      window.confirm(
        'Tem certeza de que deseja apagar todos os registros de comodato?'
      )
    ) {
      const ids = (stateRef.current.comodatos || []).map((r) => r.id);
      updateState((prev) => ({
        ...prev,
        comodatos: [],
      }));

      if (ids.length > 0) {
        runFS(clearAllComodatosFS(ids));
      }
    }
  };

  // Clients (NB / Descrição) management
  const handleSaveClient = (
    data: { nb: string; descricao: string },
    editId?: string
  ) => {
    let savedClient: ClientRecord | null = null;
    let isUpdate = false;

    updateState((prev) => {
      const current = prev.clients || [];
      const cleanNb = data.nb.trim();
      const cleanDesc = data.descricao.trim();

      if (editId) {
        isUpdate = true;
        const next = current.map((c) => {
          if (c.id === editId) {
            savedClient = { ...c, nb: cleanNb, descricao: cleanDesc };
            return savedClient;
          }
          return c;
        });
        return { ...prev, clients: next };
      }

      const existingIdx = current.findIndex(
        (c) => c.nb.trim().toLowerCase() === cleanNb.toLowerCase()
      );
      if (existingIdx >= 0) {
        isUpdate = true;
        const next = [...current];
        savedClient = {
          ...next[existingIdx],
          nb: cleanNb,
          descricao: cleanDesc,
        };
        next[existingIdx] = savedClient;
        return { ...prev, clients: next };
      }

      const newClient: ClientRecord = {
        id: sanitizeId(`cli-nb-${hashString36(cleanNb.toLowerCase())}`, 'cli'),
        nb: cleanNb,
        descricao: cleanDesc,
        criadoEm: new Date().toISOString(),
      };
      savedClient = newClient;
      return {
        ...prev,
        clients: [newClient, ...current],
      };
    });

    if (savedClient) {
      runFS(
        upsertClientFS(
          savedClient,
          effectiveOwnerUid,
          effectiveMemberUids,
          isUpdate
        )
      );
    }
  };

  const handleImportClients = (
    items: Array<{ nb: string; descricao: string }>
  ): number => {
    let importedCount = 0;
    const batchUpsertsById = new Map<string, { record: ClientRecord; isEdit: boolean }>();

    updateState((prev) => {
      const next = [...(prev.clients || [])];
      const indexByNb = new Map<string, number>();
      next.forEach((c, idx) => {
        const key = c.nb.trim().toLowerCase();
        if (key) indexByNb.set(key, idx);
      });

      items.forEach((item) => {
        const cleanNb = item.nb.trim();
        const cleanDesc = item.descricao.trim();
        if (!cleanNb || !cleanDesc) return;
        const key = cleanNb.toLowerCase();
        const existingIdx = indexByNb.get(key);
        if (typeof existingIdx === 'number') {
          const updated: ClientRecord = {
            ...next[existingIdx],
            nb: cleanNb,
            descricao: cleanDesc,
          };
          next[existingIdx] = updated;
          const prevEntry = batchUpsertsById.get(updated.id);
          batchUpsertsById.set(updated.id, {
            record: updated,
            isEdit: prevEntry ? prevEntry.isEdit : true,
          });
        } else {
          indexByNb.set(key, next.length);
          const created: ClientRecord = {
            id: sanitizeId(`cli-nb-${hashString36(key)}`, 'cli'),
            nb: cleanNb,
            descricao: cleanDesc,
            criadoEm: new Date().toISOString(),
          };
          next.push(created);
          batchUpsertsById.set(created.id, { record: created, isEdit: false });
        }
        importedCount += 1;
      });

      return { ...prev, clients: next };
    });

    const batchUpserts = Array.from(batchUpsertsById.values());
    if (batchUpserts.length > 0) {
      runFS(importClientsBatchFS(batchUpserts, effectiveOwnerUid, effectiveMemberUids));
    }

    return importedCount;
  };

  const handleDeleteClient = (id: string) => {
    if (!session || session.role !== 'manager') return;
    updateState((prev) => ({
      ...prev,
      clients: (prev.clients || []).filter((c) => c.id !== id),
    }));
    runFS(deleteClientFS(id));
  };

  const handleClearClients = () => {
    if (!session || session.role !== 'manager') return;
    if (
      window.confirm(
        'Tem certeza de que deseja apagar todos os clientes cadastrados?'
      )
    ) {
      const ids = (stateRef.current.clients || []).map((c) => c.id);
      updateState((prev) => ({
        ...prev,
        clients: [],
      }));

      if (ids.length > 0) {
        runFS(clearAllClientsFS(ids));
      }
    }
  };

  // Save from Demand Modal
  const handleSaveModalDemand = (
    demandData: Omit<Demand, 'id'>,
    editId?: string
  ) => {
    let savedDemand: Demand | null = null;
    let syncResult: ReturnType<typeof syncDemandToLogs> | null = null;

    updateState((prev) => {
      if (editId) {
        let nextLogs = prev.logs || [];
        const nextDs = prev.ds.map((d) => {
          if (d.id !== editId) return d;
          const updated: Demand = {
            ...d,
            ...demandData,
            id: editId,
            dataConclusao:
              demandData.s === 'conc'
                ? d.dataConclusao || getTodayYYYYMMDD()
                : '',
          };
          savedDemand = updated;
          if (updated.s === 'conc' || d.s === 'conc') {
            syncResult = syncDemandToLogs(nextLogs, updated, prev.cs);
            nextLogs = syncResult.logs;
          }
          return updated;
        });
        return {
          ...prev,
          ds: nextDs,
          logs: nextLogs,
        };
      } else {
        const newD: Demand = {
          ...demandData,
          id: sanitizeId(`dem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, 'dem'),
          obs: demandData.obs || '',
          concluidoEm: demandData.concluidoEm || '',
          dataConclusao: demandData.s === 'conc' ? getTodayYYYYMMDD() : '',
        };
        savedDemand = newD;
        if (newD.s === 'conc') {
          syncResult = syncDemandToLogs(prev.logs, newD, prev.cs);
        }
        return {
          ...prev,
          ds: [...prev.ds, newD],
          logs: syncResult ? syncResult.logs : prev.logs,
        };
      }
    });

    const resolvedSync = syncResult as ReturnType<typeof syncDemandToLogs> | null;
    if (savedDemand) {
      const dem = savedDemand as Demand;
      if (editId) {
        runFS(updateDemandFS(dem.id, dem));
      } else {
        runFS(createDemandFS(dem, effectiveOwnerUid, effectiveMemberUids));
      }
      if (resolvedSync?.upsertedLog) {
        runFS(upsertCompletedLogFS(resolvedSync.upsertedLog, effectiveOwnerUid, effectiveMemberUids));
      } else if (resolvedSync?.removedLogId) {
        runFS(deleteCompletedLogFS(resolvedSync.removedLogId));
      }
    }
  };

  const handleResetToSeed = () => {
    if (
      window.confirm(
        'Deseja restaurar os dados de exemplo padrão? As alterações não salvas serão substituídas.'
      )
    ) {
      const prevSnapshot = stateRef.current;
      const seed = getSeedData();
      setState(seed);
      saveState(seed);
      setSelectedColabIndex(null);
      setStatusFilter('all');

      runFS(
        replaceWorkspaceStateFS(
          seed,
          prevSnapshot,
          effectiveOwnerUid,
          effectiveMemberUids,
          true
        )
      );
    }
  };

  const handleClearAll = () => {
    if (
      window.confirm(
        'Tem certeza de que deseja apagar todos os colaboradores e demandas?'
      )
    ) {
      const prevSnapshot = stateRef.current;
      const empty: AppState = {
        t: stateRef.current.t,
        cs: [],
        ds: [],
        logs: [],
        comodatos: [],
        clients: [],
      };
      setState(empty);
      saveState(empty);
      setSelectedColabIndex(null);
      setStatusFilter('all');

      runFS(
        replaceWorkspaceStateFS(
          empty,
          prevSnapshot,
          effectiveOwnerUid,
          effectiveMemberUids,
          true
        )
      );
    }
  };

  const handleImportJSON = (imported: AppState) => {
    const prevSnapshot = stateRef.current;
    setState(imported);
    saveState(imported);

    runFS(
      replaceWorkspaceStateFS(
        imported,
        prevSnapshot,
        effectiveOwnerUid,
        effectiveMemberUids,
        true
      )
    );
  };

  const handleLogout = () => {
    try {
      localStorage.removeItem('painel_fin_logged_in');
      localStorage.removeItem('painel_fin_user');
      localStorage.removeItem('painel_fin_session');
      sessionStorage.removeItem('painel_fin_logged_in');
      sessionStorage.removeItem('painel_fin_user');
      sessionStorage.removeItem('painel_fin_session');
    } catch {}
    setSession(null);
  };

  const handleSaveCollaboratorModal = (
    data: Omit<Collaborator, 'id'>,
    editIndex?: number,
    functionsList?: ModalFunctionItem[]
  ) => {
    const prevSnapshot = stateRef.current;
    let targetColab: Collaborator | null = null;
    let targetColabIndex = 0;
    let nextColabDemands: Demand[] = [];
    let removedDemandIds: string[] = [];

    updateState((prev) => {
      let nextCs: Collaborator[];

      if (typeof editIndex === 'number' && editIndex >= 0 && prev.cs[editIndex]) {
        nextCs = [...prev.cs];
        nextCs[editIndex] = { ...nextCs[editIndex], ...data };
        targetColab = nextCs[editIndex];
        targetColabIndex = editIndex;
      } else {
        const newColab: Collaborator = {
          ...data,
          id: sanitizeId(`colab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, 'colab'),
          jornadaStatus: data.jornadaStatus || 'nao_iniciada',
          jornadaInicio: data.jornadaInicio || '',
          jornadaFim: data.jornadaFim || '',
          jornadaData: data.jornadaData || '',
        };
        targetColab = newColab;
        targetColabIndex = prev.cs.length;
        nextCs = [...prev.cs, newColab];
      }

      let nextDs = prev.ds;
      if (Array.isArray(functionsList)) {
        const otherDemands = prev.ds.filter((d) => d.c !== targetColabIndex);
        const existingColabDemands = prev.ds.filter((d) => d.c === targetColabIndex);

        const updatedColabDemands: Demand[] = functionsList.map((fn, idx) => {
          const existing = fn.id
            ? existingColabDemands.find((d) => d.id === fn.id)
            : undefined;
          const freq = fn.f || 'Diária';

          if (existing) {
            return {
              ...existing,
              a: fn.a,
              horaInicio: fn.horaInicio,
              horaFim: fn.horaFim,
              f: freq,
              p:
                isDailyFrequency(freq)
                  ? ''
                  : existing.p || prev.t.data || new Date().toISOString().split('T')[0],
            };
          }

          return {
            id: sanitizeId(`dem-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`, 'dem'),
            c: targetColabIndex,
            a: fn.a,
            f: freq,
            p:
              isDailyFrequency(freq)
                ? ''
                : prev.t.data || new Date().toISOString().split('T')[0],
            s: 'nao',
            pr: 'med',
            horaInicio: fn.horaInicio,
            horaFim: fn.horaFim,
            obs: '',
            concluidoEm: '',
            dataConclusao: '',
          };
        });

        const keptIds = new Set(updatedColabDemands.map((d) => d.id));
        removedDemandIds = existingColabDemands
          .filter((d) => !keptIds.has(d.id))
          .map((d) => d.id);
        nextColabDemands = updatedColabDemands;
        nextDs = [...otherDemands, ...updatedColabDemands];
      }

      return { ...prev, cs: nextCs, ds: nextDs };
    });

    if (targetColab) {
      const colab = targetColab as Collaborator;
      if (typeof editIndex === 'number' && editIndex >= 0 && prevSnapshot.cs[editIndex]) {
        runFS(updateCollaboratorFS(colab.id, data));
      } else {
        runFS(
          createCollaboratorFS(
            colab,
            targetColabIndex,
            effectiveOwnerUid,
            effectiveMemberUids
          )
        );
      }

      if (Array.isArray(functionsList)) {
        runFS(
          syncColabDemandsBatchFS(
            targetColabIndex,
            nextColabDemands,
            removedDemandIds,
            effectiveOwnerUid,
            effectiveMemberUids
          )
        );
      }
    }
  };

  const handlePrint = () => {
    setActiveTab('dash');
    setTimeout(() => {
      window.print();
    }, 150);
  };

  // Classic login screen with matrícula / usuário + senha
  if (!session) {
    return (
      <LoginScreen
        collaborators={state.cs}
        onLoginSuccess={(newSession) => {
          setSession(newSession);
          if (newSession.role === 'comodato') {
            setActiveTab('comodato');
          } else if (newSession.role === 'colab' && typeof newSession.colabIndex === 'number') {
            setActiveColabProfileIndex(newSession.colabIndex);
            setActiveTab('colab');
          } else {
            setActiveTab('dash');
          }
        }}
      />
    );
  }

  const isManager = session.role === 'manager';
  const isComodatoOnly = session.role === 'comodato';
  const roleLabel = isManager ? 'Gestor' : isComodatoOnly ? 'Comodatos' : 'Colaborador';

  const resolvedSessionColabIndex =
    !isManager && !isComodatoOnly
      ? (() => {
          if (session.colabId) {
            const byId = state.cs.findIndex((c) => c.id === session.colabId);
            if (byId >= 0) return byId;
          }
          if (session.name) {
            const target = session.name.trim().toLowerCase();
            const byName = state.cs.findIndex((c) => c.n.trim().toLowerCase() === target);
            if (byName >= 0) return byName;
            const byToken = state.cs.findIndex((c) =>
              c.n.trim().toLowerCase().split(/\s+/).includes(target)
            );
            if (byToken >= 0) return byToken;
          }
          return typeof session.colabIndex === 'number' && state.cs[session.colabIndex]
            ? session.colabIndex
            : 0;
        })()
      : undefined;

  // Strict role-based isolation:
  // - comodato-only users (Alecya, Paulo) can ONLY see Comodato
  // - collaborators can ONLY see their own routine, Comodato, and Cadastro de Clientes
  const effectiveTab: NavTab = isManager
    ? activeTab
    : isComodatoOnly
    ? 'comodato'
    : activeTab === 'comodato'
    ? 'comodato'
    : activeTab === 'clientes'
    ? 'clientes'
    : 'colab';
  const effectiveColabIndex: number = isManager
    ? activeColabProfileIndex
    : resolvedSessionColabIndex ?? 0;

  return (
    <div className="min-h-screen bg-[#eef3f9] dark:bg-[#0e1623] text-[#14263f] dark:text-[#e8eef7] font-sans antialiased flex flex-col transition-colors duration-200">
      {/* Top Header */}
      <Header
        texts={state.t}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode(!darkMode)}
        onExportCSV={() =>
          isComodatoOnly ? exportComodatosToCSV(state.comodatos || []) : exportToCSV(state)
        }
        currentUser={`${session.name} (${roleLabel})`}
        onLogout={handleLogout}
        selectedDashDate={isManager ? selectedDashDate : null}
        isManager={isManager}
      />

      {/* Main Navigation */}
      <Navigation
        activeTab={effectiveTab}
        activeColabIndex={effectiveTab === 'colab' ? effectiveColabIndex : null}
        collaborators={state.cs}
        onChangeTab={(tab) => {
          if (
            isManager ||
            (isComodatoOnly && tab === 'comodato') ||
            (!isComodatoOnly && (tab === 'colab' || tab === 'comodato' || tab === 'clientes'))
          ) {
            setActiveTab(tab);
          }
        }}
        onSelectColabTab={(index) => {
          if (isManager) {
            setActiveColabProfileIndex(index);
            setActiveTab('colab');
          }
        }}
        onOpenNewDemand={() => {
          if (isManager) {
            setDemandToEdit(null);
            setInitialDemandColabIndex(
              effectiveTab === 'colab' ? effectiveColabIndex : undefined
            );
            setIsModalOpen(true);
          }
        }}
        onPrint={handlePrint}
        demandsCount={dashDemands.length}
        completedLogsCount={state.logs?.length || 0}
        comodatosCount={state.comodatos?.length || 0}
        clientsCount={state.clients?.length || 0}
        userRole={session.role}
        userColabIndex={resolvedSessionColabIndex}
      />

      {/* Main Content Area */}
      <main className="flex-1 w-full px-4 sm:px-6 lg:px-8 py-4 pb-12">
        {/* Painel Geral (Only Manager Alisson has access) */}
        {isManager && effectiveTab === 'dash' && (
          <div className="space-y-4">
            {selectedDashDate === 'all' ? (
              <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-bold text-emerald-900 dark:text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    Exibindo no Dash:{' '}
                    <strong>Todas as atividades realizadas na plataforma</strong> (
                    {dashDemands.length}{' '}
                    {dashDemands.length === 1 ? 'registro' : 'registros'})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDashDate(null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-bold hover:bg-emerald-100/70 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Limpar seleção</span>
                </button>
              </div>
            ) : selectedDashDate ? (
              <div className="bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-bold text-[#0d3b73] dark:text-blue-200">
                  <Calendar className="w-4 h-4 text-[#1e6fc4] dark:text-blue-400 shrink-0" />
                  <span>
                    Exibindo no Dash a data selecionada:{' '}
                    <strong className="font-mono">{formatDate(selectedDashDate)}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {(state.logs?.length || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDashDate('all')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#1e6fc4] hover:bg-[#165a9f] text-white font-bold transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Exibir todas realizadas</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedDashDate(null)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-700 text-[#0d3b73] dark:text-blue-200 font-bold hover:bg-blue-100/70 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Limpar data selecionada</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-slate-600 dark:text-slate-300">
                  <Calendar className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span>
                    Nenhuma data selecionada — o Dash permanece zerado até você escolher uma data ou exibir todas as realizadas.
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {(state.logs?.length || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDashDate('all')}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Ver todas realizadas no Dash</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('realizadas')}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#1e6fc4] hover:bg-[#165a9f] text-white font-bold transition-colors cursor-pointer"
                  >
                    <span>Selecionar data em Atividades Realizadas</span>
                  </button>
                </div>
              </div>
            )}

            {/* 1. KPIs */}
            <KpiCards
              demands={dashDemands}
              statusFilter={statusFilter}
              onSelectStatusFilter={setStatusFilter}
            />

            {/* 2. Three-column Grid Layout */}
            <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)_285px] xl:grid-cols-[310px_minmax(0,1fr)_320px] gap-4 items-start">
              {/* Left Column: Desempenho por Colaborador */}
              <CollaboratorPerformance
                collaborators={state.cs}
                demands={dashDemands}
                selectedColabIndex={selectedColabIndex}
                onSelectColab={setSelectedColabIndex}
                onNavigateToProfile={(index) => {
                  setActiveColabProfileIndex(index);
                  setActiveTab('colab');
                }}
              />

              {/* Middle Column: Demandas em Andamento (Table) */}
              <div className="min-w-0">
                <DemandsTable
                  collaborators={state.cs}
                  demands={dashDemands}
                  statusFilter={statusFilter}
                  selectedColabIndex={selectedColabIndex}
                  onUpdateDemandStatus={handleUpdateDemandStatus}
                  onEditDemand={(demand) => {
                    setDemandToEdit(demand);
                    setInitialDemandColabIndex(demand.c);
                    setIsModalOpen(true);
                  }}
                  onDeleteDemand={handleDeleteDemand}
                />
              </div>

              {/* Right Column: Charts & Priority Breakdown */}
              <ChartsPanel collaborators={state.cs} demands={dashDemands} />
            </div>

            {/* 3. Footer Cards */}
            <FooterCards texts={state.t} />
          </div>
        )}

        {/* Tab: Atividades Realizadas (Only Manager Alisson has access) */}
        {isManager && effectiveTab === 'realizadas' && (
          <CompletedActivitiesTab
            logs={state.logs || []}
            collaborators={state.cs}
            onDeleteLog={handleDeleteLog}
            onClearLogs={handleClearLogs}
            selectedDashDate={selectedDashDate}
            onSelectDashDate={setSelectedDashDate}
            onNavigateToDash={() => setActiveTab('dash')}
          />
        )}

        {/* Tab: Controle de Comodato */}
        {effectiveTab === 'comodato' && (
          <ComodatoTab
            records={state.comodatos || []}
            clients={state.clients || []}
            onSaveRecord={handleSaveComodato}
            onDeleteRecord={handleDeleteComodato}
            onClearRecords={handleClearComodatos}
            canEdit={!isComodatoOnly}
            canDelete={isManager}
          />
        )}

        {/* Tab: Cadastro de Clientes (NB / Descrição) */}
        {effectiveTab === 'clientes' && (
          <ClientsTab
            clients={state.clients || []}
            onSaveClient={handleSaveClient}
            onImportClients={handleImportClients}
            onDeleteClient={handleDeleteClient}
            onClearClients={handleClearClients}
            canDelete={isManager}
          />
        )}

        {/* Tab: Individual Collaborator Profile & Hours Schedule */}
        {effectiveTab === 'colab' && (
          <CollaboratorProfileTab
            collaborators={state.cs}
            demands={state.ds}
            completedLogs={state.logs || []}
            activeColabIndex={effectiveColabIndex}
            onSelectColabIndex={(idx) => {
              if (isManager) setActiveColabProfileIndex(idx);
            }}
            onUpdateDemand={handleUpdateDemandFields}
            onCompleteDemand={handleCompleteDemand}
            onOpenNewDemand={(colabIndex) => {
              if (isManager) {
                setDemandToEdit(null);
                setInitialDemandColabIndex(colabIndex);
                setIsModalOpen(true);
              }
            }}
            onEditDemand={(demand) => {
              if (isManager) {
                setDemandToEdit(demand);
                setInitialDemandColabIndex(demand.c);
                setIsModalOpen(true);
              }
            }}
            onDeleteDemand={(id) => {
              if (isManager) handleDeleteDemand(id);
            }}
            onEditCollaborator={(index, colab) => {
              if (isManager) {
                setColabToEdit({ index, data: colab });
                setIsColabModalOpen(true);
              }
            }}
            onUpdateCollaboratorJornada={handleUpdateCollaboratorJornada}
            isManager={isManager}
          />
        )}

        {/* Tab 2: Cadastro de Colaboradores e Funções Geral (Only Manager) */}
        {isManager && effectiveTab === 'colabs' && (
          <CollaboratorsTab
            collaborators={state.cs}
            demands={state.ds}
            onOpenNewCollaborator={() => {
              setColabToEdit(null);
              setIsColabModalOpen(true);
            }}
            onEditCollaborator={(index, colab) => {
              setColabToEdit({ index, data: colab });
              setIsColabModalOpen(true);
            }}
            onDeleteCollaborator={handleDeleteCollaborator}
            onSelectColabInDashboard={(index) => {
              setSelectedColabIndex(index);
              setActiveTab('dash');
            }}
            onSelectColabProfile={(index) => {
              setActiveColabProfileIndex(index);
              setActiveTab('colab');
            }}
            onAddDemandForColab={(index) => {
              setDemandToEdit(null);
              setInitialDemandColabIndex(index);
              setIsModalOpen(true);
            }}
          />
        )}

        {/* Tab 3: Configurações Gerais e Preenchimento (Only Manager) */}
        {isManager && effectiveTab === 'ed' && (
          <DataEntryTab
            state={state}
            onUpdateText={handleUpdateText}
            onAddCollaborator={() => {
              setColabToEdit(null);
              setIsColabModalOpen(true);
            }}
            onUpdateCollaborator={handleUpdateCollaborator}
            onDeleteCollaborator={handleDeleteCollaborator}
            onAddDemand={handleAddDemand}
            onUpdateDemand={handleUpdateDemand}
            onDeleteDemand={handleDeleteDemand}
            onResetToSeed={handleResetToSeed}
            onClearAll={handleClearAll}
            onImportJSON={handleImportJSON}
          />
        )}
      </main>

      {/* Modal for Creating or Editing Demand */}
      <DemandModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        collaborators={state.cs}
        demandToEdit={demandToEdit}
        defaultDate={state.t.data}
        initialColabIndex={initialDemandColabIndex}
        onSaveDemand={handleSaveModalDemand}
      />

      {/* Modal for Creating or Editing Collaborator & Functions */}
      <CollaboratorModal
        isOpen={isColabModalOpen}
        onClose={() => setIsColabModalOpen(false)}
        collaboratorToEdit={colabToEdit}
        collaboratorDemands={
          colabToEdit ? state.ds.filter((d) => d.c === colabToEdit.index) : []
        }
        onSave={handleSaveCollaboratorModal}
      />
    </div>
  );
}
