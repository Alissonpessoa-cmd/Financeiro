import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, type User } from '../firebase';
import {
  AppState,
  ClientRecord,
  Collaborator,
  ComodatoOperationType,
  ComodatoRecord,
  CompletedActivityLog,
  DashboardTexts,
  Demand,
  PriorityKey,
  StatusKey,
} from '../types';
import { DEFAULT_TEXTS } from '../data';
import { calculateDuration, calculateDurationMinutes, getTodayYYYYMMDD, isDailyFrequency } from '../utils';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'alissonpessoa123@hotmail.com';

// Volumetric limits synchronized verbatim with firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  idMax: 128,
  idPattern: /^[a-zA-Z0-9_\-]+$/,
  displayNameMax: 120,
  emailMax: 200,
  tituloMax: 120,
  setorMax: 120,
  sloganMax: 300,
  dataMax: 20,
  footerTitleMax: 120,
  footerTextMax: 300,
  collabNameMax: 120,
  collabDescMax: 500,
  colorMax: 20,
  timeMax: 16,
  demandActivityMax: 300,
  frequencyMax: 40,
  obsMax: 500,
  isoMax: 40,
  duracaoMax: 30,
  comodatoMapaMax: 80,
  comodatoMotoristaMax: 120,
  comodatoPlacaMax: 20,
  clientNbMax: 60,
  clientDescMax: 200,
  equipamentoMax: 80,
  maxMemberUids: 25,
} as const;

export interface TeamMemberDoc {
  uid: string;
  label: string;
  role: 'manager' | 'colab';
  addedByUid: string;
}

export interface WorkspaceSubscriptionHandlers {
  onSettings: (texts: DashboardTexts, ownerUid: string, memberUids: string[], existsInDb: boolean) => void;
  onCollaborators: (cs: Collaborator[]) => void;
  onDemands: (ds: Demand[]) => void;
  onCompletedLogs: (logs: CompletedActivityLog[]) => void;
  onComodatos?: (comodatos: ComodatoRecord[]) => void;
  onClients: (clients: ClientRecord[]) => void;
  onTeamMembers?: (members: TeamMemberDoc[]) => void;
  onError: (error: Error) => void;
}

function truncateStr(val: unknown, max: number, fallback = ''): string {
  const str = typeof val === 'string' ? val : String(val ?? fallback);
  return str.slice(0, max);
}

export function sanitizeId(raw: string, prefix = 'id'): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_\-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, BLUEPRINT_LIMITS.idMax);
  if (cleaned && BLUEPRINT_LIMITS.idPattern.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function sanitizeMemberUids(uids: string[], mustIncludeUid?: string): string[] {
  const set = new Set<string>();
  if (mustIncludeUid && BLUEPRINT_LIMITS.idPattern.test(mustIncludeUid)) {
    set.add(mustIncludeUid.slice(0, BLUEPRINT_LIMITS.idMax));
  }
  for (const uid of uids) {
    if (typeof uid === 'string' && uid.trim() && BLUEPRINT_LIMITS.idPattern.test(uid.trim())) {
      set.add(uid.trim().slice(0, BLUEPRINT_LIMITS.idMax));
    }
    if (set.size >= BLUEPRINT_LIMITS.maxMemberUids) break;
  }
  return Array.from(set);
}

export function isBootstrappedAdminEmail(user: User | null): boolean {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
  );
}

export async function checkUserAccess(user: User): Promise<{
  isAdmin: boolean;
  isTeamMember: boolean;
}> {
  const bootstrapped = isBootstrappedAdminEmail(user);
  let adminDocExists = false;
  let teamDocExists = false;

  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    adminDocExists = adminSnap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `admins/${user.uid}`);
  }

  const isAdmin = bootstrapped || adminDocExists;

  if (!isAdmin) {
    try {
      const teamSnap = await getDoc(doc(db, 'teamMembers', user.uid));
      teamDocExists = teamSnap.exists();
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `teamMembers/${user.uid}`);
    }
  }

  return {
    isAdmin,
    isTeamMember: isAdmin || teamDocExists,
  };
}

export async function syncAuthenticatedUserProfile(
  user: User,
  isAdminUser: boolean
): Promise<void> {
  if (!user.emailVerified) return;

  const userRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');
  const displayName = truncateStr(
    user.displayName || user.email?.split('@')[0] || 'Usuário',
    BLUEPRINT_LIMITS.displayNameMax,
    'Usuário'
  ).trim() || 'Usuário';

  try {
    const existingSnap = await getDoc(userRef);
    if (!existingSnap.exists()) {
      await setDoc(userRef, {
        uid: sanitizeId(user.uid, 'usr'),
        displayName,
        role: isAdminUser ? 'manager' : 'colab',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = existingSnap.data();
      const updates: Record<string, unknown> = {
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (isAdminUser && existingData?.role !== 'manager') {
        updates.role = 'manager';
      }
      await updateDoc(userRef, updates);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }

  try {
    const privateSnap = await getDoc(privateRef);
    const email = truncateStr(user.email || '', BLUEPRINT_LIMITS.emailMax);
    if (email) {
      if (!privateSnap.exists()) {
        await setDoc(privateRef, {
          email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (privateSnap.data()?.email !== email) {
        await updateDoc(privateRef, {
          email,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/private/info`);
  }
}

function buildSettingsFields(t: DashboardTexts) {
  return {
    titulo: truncateStr(t.titulo ?? DEFAULT_TEXTS.titulo, BLUEPRINT_LIMITS.tituloMax),
    setor: truncateStr(t.setor ?? DEFAULT_TEXTS.setor, BLUEPRINT_LIMITS.setorMax),
    slogan: truncateStr(t.slogan ?? DEFAULT_TEXTS.slogan, BLUEPRINT_LIMITS.sloganMax),
    data: truncateStr(t.data ?? DEFAULT_TEXTS.data, BLUEPRINT_LIMITS.dataMax),
    f1t: truncateStr(t.f1t ?? DEFAULT_TEXTS.f1t, BLUEPRINT_LIMITS.footerTitleMax),
    f1: truncateStr(t.f1 ?? DEFAULT_TEXTS.f1, BLUEPRINT_LIMITS.footerTextMax),
    f2t: truncateStr(t.f2t ?? DEFAULT_TEXTS.f2t, BLUEPRINT_LIMITS.footerTitleMax),
    f2: truncateStr(t.f2 ?? DEFAULT_TEXTS.f2, BLUEPRINT_LIMITS.footerTextMax),
    f3t: truncateStr(t.f3t ?? DEFAULT_TEXTS.f3t, BLUEPRINT_LIMITS.footerTitleMax),
    f3: truncateStr(t.f3 ?? DEFAULT_TEXTS.f3, BLUEPRINT_LIMITS.footerTextMax),
    f4: truncateStr(t.f4 ?? DEFAULT_TEXTS.f4, BLUEPRINT_LIMITS.footerTextMax),
  };
}

function buildCollaboratorCreatePayload(
  colab: Collaborator,
  order: number,
  ownerUid: string,
  memberUids: string[]
) {
  const safeId = sanitizeId(colab.id, 'colab');
  const validStatus =
    colab.jornadaStatus &&
    ['nao_iniciada', 'em_andamento', 'finalizada'].includes(colab.jornadaStatus)
      ? colab.jornadaStatus
      : 'nao_iniciada';

  return {
    id: safeId,
    n: truncateStr(colab.n, BLUEPRINT_LIMITS.collabNameMax),
    d: truncateStr(colab.d, BLUEPRINT_LIMITS.collabDescMax),
    c: truncateStr(colab.c || '#1e7fd8', BLUEPRINT_LIMITS.colorMax, '#1e7fd8') || '#1e7fd8',
    order: Math.max(0, Math.min(500, Number.isFinite(order) ? Math.floor(order) : 0)),
    jornadaStatus: validStatus,
    jornadaInicio: truncateStr(colab.jornadaInicio || '', BLUEPRINT_LIMITS.timeMax),
    jornadaFim: truncateStr(colab.jornadaFim || '', BLUEPRINT_LIMITS.timeMax),
    jornadaData: truncateStr(colab.jornadaData || '', BLUEPRINT_LIMITS.dataMax),
    ownerUid: sanitizeId(ownerUid, 'usr'),
    memberUids: sanitizeMemberUids(memberUids, ownerUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildDemandCreatePayload(
  demand: Demand,
  ownerUid: string,
  memberUids: string[]
) {
  const safeId = sanitizeId(demand.id, 'dem');
  const status: StatusKey = ['conc', 'and', 'nao', 'atr'].includes(demand.s)
    ? demand.s
    : 'nao';
  const priority: PriorityKey = ['urg', 'alta', 'med', 'bai'].includes(demand.pr)
    ? demand.pr
    : 'med';

  return {
    id: safeId,
    c: Math.max(0, Math.min(500, typeof demand.c === 'number' ? Math.floor(demand.c) : 0)),
    a: truncateStr(demand.a, BLUEPRINT_LIMITS.demandActivityMax),
    f: truncateStr(demand.f || 'Diária', BLUEPRINT_LIMITS.frequencyMax),
    p: truncateStr(isDailyFrequency(demand.f) ? '' : demand.p || '', BLUEPRINT_LIMITS.dataMax),
    s: status,
    pr: priority,
    horaInicio: truncateStr(demand.horaInicio || '08:00', BLUEPRINT_LIMITS.timeMax),
    horaFim: truncateStr(demand.horaFim || '12:00', BLUEPRINT_LIMITS.timeMax),
    obs: truncateStr(demand.obs || '', BLUEPRINT_LIMITS.obsMax),
    concluidoEm: truncateStr(demand.concluidoEm || '', BLUEPRINT_LIMITS.isoMax),
    dataConclusao: truncateStr(demand.dataConclusao || '', BLUEPRINT_LIMITS.dataMax),
    ownerUid: sanitizeId(ownerUid, 'usr'),
    memberUids: sanitizeMemberUids(memberUids, ownerUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildCompletedLogCreatePayload(
  log: CompletedActivityLog,
  ownerUid: string,
  memberUids: string[]
) {
  const safeId = sanitizeId(log.id, 'log');
  const hInicio = truncateStr(log.horaInicio || '08:00', BLUEPRINT_LIMITS.timeMax);
  const hFim = truncateStr(log.horaFim || '12:00', BLUEPRINT_LIMITS.timeMax);
  const duracaoMinutos = Math.max(
    0,
    Math.min(
      1440,
      typeof log.duracaoMinutos === 'number' && Number.isFinite(log.duracaoMinutos)
        ? Math.floor(log.duracaoMinutos)
        : calculateDurationMinutes(hInicio, hFim)
    )
  );

  return {
    id: safeId,
    demandId: truncateStr(log.demandId || '', BLUEPRINT_LIMITS.idMax),
    colabIndex: Math.max(0, Math.min(500, typeof log.colabIndex === 'number' ? Math.floor(log.colabIndex) : 0)),
    colabName: truncateStr(log.colabName || 'Colaborador', BLUEPRINT_LIMITS.collabNameMax),
    colabColor: truncateStr(log.colabColor || '#1e7fd8', BLUEPRINT_LIMITS.colorMax),
    atividade: truncateStr(log.atividade || '', BLUEPRINT_LIMITS.demandActivityMax),
    frequencia: truncateStr(log.frequencia || 'Diária', BLUEPRINT_LIMITS.frequencyMax),
    prioridade: (['urg', 'alta', 'med', 'bai'].includes(log.prioridade)
      ? log.prioridade
      : 'med') as PriorityKey,
    horaInicio: hInicio,
    horaFim: hFim,
    duracao: truncateStr(log.duracao || calculateDuration(hInicio, hFim), BLUEPRINT_LIMITS.duracaoMax),
    duracaoMinutos,
    dataConclusao: truncateStr(log.dataConclusao || getTodayYYYYMMDD(), BLUEPRINT_LIMITS.dataMax),
    concluidoEm: truncateStr(log.concluidoEm || new Date().toISOString(), BLUEPRINT_LIMITS.isoMax),
    obs: truncateStr(log.obs || '', BLUEPRINT_LIMITS.obsMax),
    ownerUid: sanitizeId(ownerUid, 'usr'),
    memberUids: sanitizeMemberUids(memberUids, ownerUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildComodatoCreatePayload(
  rec: ComodatoRecord,
  ownerUid: string,
  memberUids: string[]
) {
  const safeId = sanitizeId(rec.id, 'com');
  const tipoOp: ComodatoOperationType = ['Empréstimo', 'Venda', 'Recolha'].includes(
    rec.tipoOperacao
  )
    ? rec.tipoOperacao
    : 'Empréstimo';
  const qty = Math.max(
    1,
    Math.min(99999, typeof rec.quantidade === 'number' && Number.isFinite(rec.quantidade) ? Math.floor(rec.quantidade) : 1)
  );

  return {
    id: safeId,
    tipoOperacao: tipoOp,
    mapa: truncateStr(rec.mapa.trim() || '-', BLUEPRINT_LIMITS.comodatoMapaMax),
    motorista: truncateStr(rec.motorista.trim() || '-', BLUEPRINT_LIMITS.comodatoMotoristaMax),
    placa: truncateStr(rec.placa.trim() || '-', BLUEPRINT_LIMITS.comodatoPlacaMax),
    observacao: truncateStr(rec.observacao || '', BLUEPRINT_LIMITS.obsMax),
    data: truncateStr(rec.data || getTodayYYYYMMDD(), BLUEPRINT_LIMITS.dataMax),
    nb: truncateStr(rec.nb || '', BLUEPRINT_LIMITS.clientNbMax),
    cliente: truncateStr(rec.cliente.trim() || '-', BLUEPRINT_LIMITS.clientDescMax),
    quantidade: qty,
    tipoEquipamento: truncateStr(rec.tipoEquipamento.trim() || 'Freezer', BLUEPRINT_LIMITS.equipamentoMax),
    criadoEm: truncateStr(rec.criadoEm || new Date().toISOString(), BLUEPRINT_LIMITS.isoMax),
    ownerUid: sanitizeId(ownerUid, 'usr'),
    memberUids: sanitizeMemberUids(memberUids, ownerUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildClientCreatePayload(
  cli: ClientRecord,
  ownerUid: string,
  memberUids: string[]
) {
  const safeId = sanitizeId(cli.id, 'cli');
  return {
    id: safeId,
    nb: truncateStr(cli.nb.trim() || '-', BLUEPRINT_LIMITS.clientNbMax),
    descricao: truncateStr(cli.descricao.trim() || '-', BLUEPRINT_LIMITS.clientDescMax),
    criadoEm: truncateStr(cli.criadoEm || new Date().toISOString(), BLUEPRINT_LIMITS.isoMax),
    ownerUid: sanitizeId(ownerUid, 'usr'),
    memberUids: sanitizeMemberUids(memberUids, ownerUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

async function commitBatchChunked(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>,
  pathContext: string
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK_SIZE);
    for (const op of slice) {
      op(batch);
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, pathContext);
    }
  }
}

export async function ensureWorkspaceInitialized(
  uid: string,
  initialState: AppState
): Promise<void> {
  const settingsRef = doc(db, 'settings', 'dashboard');
  try {
    const settingsSnap = await getDoc(settingsRef);
    if (settingsSnap.exists()) return;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/dashboard');
  }

  const memberUids = sanitizeMemberUids([uid], uid);
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  ops.push((batch) => {
    batch.set(settingsRef, {
      ...buildSettingsFields(initialState.t),
      ownerUid: sanitizeId(uid, 'usr'),
      memberUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  initialState.cs.forEach((colab, idx) => {
    const payload = buildCollaboratorCreatePayload(colab, idx, uid, memberUids);
    ops.push((batch) => batch.set(doc(db, 'collaborators', payload.id), payload));
  });

  initialState.ds.forEach((dem) => {
    const payload = buildDemandCreatePayload(dem, uid, memberUids);
    ops.push((batch) => batch.set(doc(db, 'demands', payload.id), payload));
  });

  (initialState.logs || []).forEach((log) => {
    const payload = buildCompletedLogCreatePayload(log, uid, memberUids);
    ops.push((batch) => batch.set(doc(db, 'completedLogs', payload.id), payload));
  });

  (initialState.comodatos || []).forEach((com) => {
    const payload = buildComodatoCreatePayload(com, uid, memberUids);
    ops.push((batch) => batch.set(doc(db, 'comodatos', payload.id), payload));
  });

  (initialState.clients || []).forEach((cli) => {
    const payload = buildClientCreatePayload(cli, uid, memberUids);
    ops.push((batch) => batch.set(doc(db, 'clients', payload.id), payload));
  });

  await commitBatchChunked(ops, 'settings/dashboard');
}

export function subscribeWorkspaceData(
  uid: string,
  handlers: WorkspaceSubscriptionHandlers
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const safeUid = sanitizeId(uid || 'painel-fin-v1', 'usr');

  const handleSnapshotErr =
    (path: string, op: OperationType = OperationType.LIST) =>
    (err: unknown) => {
      try {
        handleFirestoreError(err, op, path);
      } catch (wrapped) {
        handlers.onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    };

  // 1. Settings
  unsubs.push(
    onSnapshot(
      doc(db, 'settings', 'dashboard'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const texts: DashboardTexts = {
            titulo: String(data.titulo ?? DEFAULT_TEXTS.titulo),
            setor: String(data.setor ?? DEFAULT_TEXTS.setor),
            slogan: String(data.slogan ?? DEFAULT_TEXTS.slogan),
            data: String(data.data ?? DEFAULT_TEXTS.data),
            f1t: String(data.f1t ?? DEFAULT_TEXTS.f1t),
            f1: String(data.f1 ?? DEFAULT_TEXTS.f1),
            f2t: String(data.f2t ?? DEFAULT_TEXTS.f2t),
            f2: String(data.f2 ?? DEFAULT_TEXTS.f2),
            f3t: String(data.f3t ?? DEFAULT_TEXTS.f3t),
            f3: String(data.f3 ?? DEFAULT_TEXTS.f3),
            f4: String(data.f4 ?? DEFAULT_TEXTS.f4),
          };
          const memberUids = Array.isArray(data.memberUids)
            ? data.memberUids.filter((m: unknown): m is string => typeof m === 'string')
            : [safeUid];
          handlers.onSettings(texts, String(data.ownerUid || safeUid), memberUids, true);
        } else {
          handlers.onSettings({ ...DEFAULT_TEXTS }, safeUid, [safeUid], false);
        }
      },
      handleSnapshotErr('settings/dashboard', OperationType.GET)
    )
  );

  const buildWorkspaceQuery = (colName: string) =>
    query(collection(db, colName), where('ownerUid', '==', safeUid));

  // 2. Collaborators
  unsubs.push(
    onSnapshot(
      buildWorkspaceQuery('collaborators'),
      (snap) => {
        const rows = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              order: typeof data.order === 'number' ? data.order : 999,
              colab: {
                id: String(data.id || d.id),
                n: String(data.n ?? ''),
                d: String(data.d ?? ''),
                c: String(data.c || '#1e7fd8'),
                jornadaStatus: (data.jornadaStatus || 'nao_iniciada') as Collaborator['jornadaStatus'],
                jornadaInicio: String(data.jornadaInicio || ''),
                jornadaFim: String(data.jornadaFim || ''),
                jornadaData: String(data.jornadaData || ''),
              } as Collaborator,
            };
          })
          .sort((a, b) => a.order - b.order)
          .map((item) => item.colab);
        handlers.onCollaborators(rows);
      },
      handleSnapshotErr('collaborators')
    )
  );

  // 3. Demands
  unsubs.push(
    onSnapshot(
      buildWorkspaceQuery('demands'),
      (snap) => {
        const rows: Demand[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            c: typeof data.c === 'number' ? data.c : 0,
            a: String(data.a ?? ''),
            f: String(data.f || 'Diária'),
            p: String(data.p || ''),
            s: (['conc', 'and', 'nao', 'atr'].includes(data.s) ? data.s : 'nao') as StatusKey,
            pr: (['urg', 'alta', 'med', 'bai'].includes(data.pr) ? data.pr : 'med') as PriorityKey,
            horaInicio: String(data.horaInicio || '08:00'),
            horaFim: String(data.horaFim || '12:00'),
            obs: String(data.obs || ''),
            concluidoEm: String(data.concluidoEm || ''),
            dataConclusao: String(data.dataConclusao || ''),
          };
        });
        handlers.onDemands(rows);
      },
      handleSnapshotErr('demands')
    )
  );

  // 4. Completed Activity Logs
  unsubs.push(
    onSnapshot(
      buildWorkspaceQuery('completedLogs'),
      (snap) => {
        const rows: CompletedActivityLog[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: String(data.id || d.id),
              demandId: String(data.demandId || ''),
              colabIndex: typeof data.colabIndex === 'number' ? data.colabIndex : 0,
              colabName: String(data.colabName || 'Colaborador'),
              colabColor: String(data.colabColor || '#1e7fd8'),
              atividade: String(data.atividade || ''),
              frequencia: String(data.frequencia || 'Diária'),
              prioridade: (['urg', 'alta', 'med', 'bai'].includes(data.prioridade)
                ? data.prioridade
                : 'med') as PriorityKey,
              horaInicio: String(data.horaInicio || '08:00'),
              horaFim: String(data.horaFim || '12:00'),
              duracao: String(data.duracao || ''),
              duracaoMinutos: typeof data.duracaoMinutos === 'number' ? data.duracaoMinutos : 0,
              dataConclusao: String(data.dataConclusao || ''),
              concluidoEm: String(data.concluidoEm || ''),
              obs: String(data.obs || ''),
            };
          })
          .sort((a, b) => (b.concluidoEm || '').localeCompare(a.concluidoEm || ''));
        handlers.onCompletedLogs(rows);
      },
      handleSnapshotErr('completedLogs')
    )
  );

  // 5. Comodatos (optional)
  if (handlers.onComodatos) {
    const onComodatosHandler = handlers.onComodatos;
    unsubs.push(
      onSnapshot(
        buildWorkspaceQuery('comodatos'),
        (snap) => {
          const rows: ComodatoRecord[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id || d.id),
                tipoOperacao: (['Empréstimo', 'Venda', 'Recolha'].includes(data.tipoOperacao)
                  ? data.tipoOperacao
                  : 'Empréstimo') as ComodatoOperationType,
                mapa: String(data.mapa || ''),
                motorista: String(data.motorista || ''),
                placa: String(data.placa || ''),
                observacao: String(data.observacao || ''),
                data: String(data.data || ''),
                nb: String(data.nb || ''),
                cliente: String(data.cliente || ''),
                quantidade: typeof data.quantidade === 'number' ? data.quantidade : 1,
                tipoEquipamento: String(data.tipoEquipamento || ''),
                criadoEm: String(data.criadoEm || ''),
              };
            })
            .sort((a, b) => (b.criadoEm || '').localeCompare(a.criadoEm || ''));
          onComodatosHandler(rows);
        },
        handleSnapshotErr('comodatos')
      )
    );
  }

  // 6. Clients
  unsubs.push(
    onSnapshot(
      buildWorkspaceQuery('clients'),
      (snap) => {
        const rows: ClientRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: String(data.id || d.id),
              nb: String(data.nb || ''),
              descricao: String(data.descricao || ''),
              criadoEm: String(data.criadoEm || ''),
            };
          })
          .sort((a, b) => (b.criadoEm || '').localeCompare(a.criadoEm || ''));
        handlers.onClients(rows);
      },
      handleSnapshotErr('clients')
    )
  );

  return () => {
    unsubs.forEach((unsub) => unsub());
  };
}

// Mutations

export async function saveDashboardTextsFS(
  texts: DashboardTexts,
  ownerUid: string,
  memberUids: string[]
): Promise<void> {
  const ref = doc(db, 'settings', 'dashboard');
  try {
    const snap = await getDoc(ref);
    const fields = buildSettingsFields(texts);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...fields,
        ownerUid: sanitizeId(ownerUid, 'usr'),
        memberUids: sanitizeMemberUids(memberUids, ownerUid),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/dashboard');
  }
}

export async function createCollaboratorFS(
  colab: Collaborator,
  order: number,
  ownerUid: string,
  memberUids: string[]
): Promise<void> {
  const payload = buildCollaboratorCreatePayload(colab, order, ownerUid, memberUids);
  try {
    await setDoc(doc(db, 'collaborators', payload.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `collaborators/${payload.id}`);
  }
}

export async function updateCollaboratorFS(
  id: string,
  updates: Partial<Collaborator>
): Promise<void> {
  const safeId = sanitizeId(id, 'colab');
  const cleanUpdates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.n !== undefined) {
    cleanUpdates.n = truncateStr(updates.n, BLUEPRINT_LIMITS.collabNameMax);
  }
  if (updates.d !== undefined) {
    cleanUpdates.d = truncateStr(updates.d, BLUEPRINT_LIMITS.collabDescMax);
  }
  if (updates.c !== undefined) {
    cleanUpdates.c = truncateStr(updates.c || '#1e7fd8', BLUEPRINT_LIMITS.colorMax, '#1e7fd8');
  }
  if (updates.jornadaStatus !== undefined) {
    cleanUpdates.jornadaStatus = ['nao_iniciada', 'em_andamento', 'finalizada'].includes(
      updates.jornadaStatus
    )
      ? updates.jornadaStatus
      : 'nao_iniciada';
  }
  if (updates.jornadaInicio !== undefined) {
    cleanUpdates.jornadaInicio = truncateStr(updates.jornadaInicio, BLUEPRINT_LIMITS.timeMax);
  }
  if (updates.jornadaFim !== undefined) {
    cleanUpdates.jornadaFim = truncateStr(updates.jornadaFim, BLUEPRINT_LIMITS.timeMax);
  }
  if (updates.jornadaData !== undefined) {
    cleanUpdates.jornadaData = truncateStr(updates.jornadaData, BLUEPRINT_LIMITS.dataMax);
  }

  try {
    await updateDoc(doc(db, 'collaborators', safeId), cleanUpdates);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `collaborators/${safeId}`);
  }
}

export async function deleteCollaboratorAndShiftDemandsFS(
  deletedColabId: string,
  deletedIndex: number,
  remainingColabs: Collaborator[],
  allDemands: Demand[]
): Promise<void> {
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const safeDeletedId = sanitizeId(deletedColabId, 'colab');

  let existingColabIds = new Set<string>();
  let existingDemandIds = new Set<string>();
  try {
    const [colabSnap, demandSnap] = await Promise.all([
      getDocs(collection(db, 'collaborators')),
      getDocs(collection(db, 'demands')),
    ]);
    existingColabIds = new Set(colabSnap.docs.map((d) => d.id));
    existingDemandIds = new Set(demandSnap.docs.map((d) => d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `collaborators/${safeDeletedId}`);
  }

  if (existingColabIds.has(safeDeletedId)) {
    ops.push((batch) => batch.delete(doc(db, 'collaborators', safeDeletedId)));
  }

  remainingColabs.forEach((c, idx) => {
    const cId = sanitizeId(c.id, 'colab');
    if (existingColabIds.has(cId)) {
      ops.push((batch) =>
        batch.update(doc(db, 'collaborators', cId), {
          order: idx,
          updatedAt: serverTimestamp(),
        })
      );
    }
  });

  allDemands.forEach((d) => {
    const demId = sanitizeId(d.id, 'dem');
    if (!existingDemandIds.has(demId)) return;
    if (d.c === deletedIndex) {
      ops.push((batch) => batch.delete(doc(db, 'demands', demId)));
    } else if (d.c > deletedIndex) {
      ops.push((batch) =>
        batch.update(doc(db, 'demands', demId), {
          c: d.c - 1,
          updatedAt: serverTimestamp(),
        })
      );
    }
  });

  await commitBatchChunked(ops, `collaborators/${safeDeletedId}`);
}

export async function createDemandFS(
  demand: Demand,
  ownerUid: string,
  memberUids: string[]
): Promise<void> {
  const payload = buildDemandCreatePayload(demand, ownerUid, memberUids);
  try {
    await setDoc(doc(db, 'demands', payload.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `demands/${payload.id}`);
  }
}

export async function updateDemandFS(id: string, updates: Partial<Demand>): Promise<void> {
  const safeId = sanitizeId(id, 'dem');
  const cleanUpdates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (typeof updates.c === 'number') {
    cleanUpdates.c = Math.max(0, Math.min(500, Math.floor(updates.c)));
  }
  if (updates.a !== undefined) {
    cleanUpdates.a = truncateStr(updates.a, BLUEPRINT_LIMITS.demandActivityMax);
  }
  if (updates.f !== undefined) {
    cleanUpdates.f = truncateStr(updates.f, BLUEPRINT_LIMITS.frequencyMax);
  }
  if (updates.p !== undefined) {
    cleanUpdates.p = truncateStr(updates.p, BLUEPRINT_LIMITS.dataMax);
  }
  if (updates.s !== undefined) {
    cleanUpdates.s = ['conc', 'and', 'nao', 'atr'].includes(updates.s) ? updates.s : 'nao';
  }
  if (updates.pr !== undefined) {
    cleanUpdates.pr = ['urg', 'alta', 'med', 'bai'].includes(updates.pr) ? updates.pr : 'med';
  }
  if (updates.horaInicio !== undefined) {
    cleanUpdates.horaInicio = truncateStr(updates.horaInicio, BLUEPRINT_LIMITS.timeMax);
  }
  if (updates.horaFim !== undefined) {
    cleanUpdates.horaFim = truncateStr(updates.horaFim, BLUEPRINT_LIMITS.timeMax);
  }
  if (updates.obs !== undefined) {
    cleanUpdates.obs = truncateStr(updates.obs, BLUEPRINT_LIMITS.obsMax);
  }
  if (updates.concluidoEm !== undefined) {
    cleanUpdates.concluidoEm = truncateStr(updates.concluidoEm, BLUEPRINT_LIMITS.isoMax);
  }
  if (updates.dataConclusao !== undefined) {
    cleanUpdates.dataConclusao = truncateStr(updates.dataConclusao, BLUEPRINT_LIMITS.dataMax);
  }

  try {
    await updateDoc(doc(db, 'demands', safeId), cleanUpdates);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `demands/${safeId}`);
  }
}

export async function deleteDemandFS(id: string): Promise<void> {
  const safeId = sanitizeId(id, 'dem');
  try {
    await deleteDoc(doc(db, 'demands', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `demands/${safeId}`);
  }
}

export async function syncColabDemandsBatchFS(
  colabIndex: number,
  nextDemandsForColab: Demand[],
  removedDemandIds: string[],
  ownerUid: string,
  memberUids: string[]
): Promise<void> {
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const safeOwner = sanitizeId(ownerUid, 'usr');

  let existingDemandIds = new Set<string>();
  try {
    const snap = await getDocs(
      query(collection(db, 'demands'), where('ownerUid', '==', safeOwner))
    );
    existingDemandIds = new Set(snap.docs.map((d) => d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'demands');
  }

  removedDemandIds.forEach((id) => {
    const safeId = sanitizeId(id, 'dem');
    if (existingDemandIds.has(safeId)) {
      ops.push((batch) => batch.delete(doc(db, 'demands', safeId)));
    }
  });

  nextDemandsForColab.forEach((d) => {
    const safeId = sanitizeId(d.id, 'dem');
    const payload = buildDemandCreatePayload({ ...d, c: colabIndex }, ownerUid, memberUids);
    const ref = doc(db, 'demands', safeId);
    if (existingDemandIds.has(safeId)) {
      ops.push((batch) =>
        batch.update(ref, {
          c: payload.c,
          a: payload.a,
          f: payload.f,
          p: payload.p,
          s: payload.s,
          pr: payload.pr,
          horaInicio: payload.horaInicio,
          horaFim: payload.horaFim,
          obs: payload.obs,
          concluidoEm: payload.concluidoEm,
          dataConclusao: payload.dataConclusao,
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      ops.push((batch) => batch.set(ref, payload));
    }
  });

  await commitBatchChunked(ops, 'demands');
}

export async function upsertCompletedLogFS(
  log: CompletedActivityLog,
  ownerUid: string,
  memberUids: string[]
): Promise<void> {
  const payload = buildCompletedLogCreatePayload(log, ownerUid, memberUids);
  const ref = doc(db, 'completedLogs', payload.id);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, payload);
    } else {
      await updateDoc(ref, {
        horaInicio: payload.horaInicio,
        horaFim: payload.horaFim,
        duracao: payload.duracao,
        duracaoMinutos: payload.duracaoMinutos,
        dataConclusao: payload.dataConclusao,
        concluidoEm: payload.concluidoEm,
        obs: payload.obs,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `completedLogs/${payload.id}`);
  }
}

export async function deleteCompletedLogFS(id: string): Promise<void> {
  const safeId = sanitizeId(id, 'log');
  try {
    await deleteDoc(doc(db, 'completedLogs', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `completedLogs/${safeId}`);
  }
}

export async function clearAllCompletedLogsFS(ids: string[]): Promise<void> {
  const ops = ids.map((id) => (batch: ReturnType<typeof writeBatch>) =>
    batch.delete(doc(db, 'completedLogs', sanitizeId(id, 'log')))
  );
  await commitBatchChunked(ops, 'completedLogs');
}

export async function upsertComodatoFS(
  rec: ComodatoRecord,
  ownerUid: string,
  memberUids: string[],
  isEdit: boolean
): Promise<void> {
  const payload = buildComodatoCreatePayload(rec, ownerUid, memberUids);
  const ref = doc(db, 'comodatos', payload.id);
  try {
    if (isEdit) {
      await updateDoc(ref, {
        tipoOperacao: payload.tipoOperacao,
        mapa: payload.mapa,
        motorista: payload.motorista,
        placa: payload.placa,
        observacao: payload.observacao,
        data: payload.data,
        nb: payload.nb,
        cliente: payload.cliente,
        quantidade: payload.quantidade,
        tipoEquipamento: payload.tipoEquipamento,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `comodatos/${payload.id}`);
  }
}

export async function deleteComodatoFS(id: string): Promise<void> {
  const safeId = sanitizeId(id, 'com');
  try {
    await deleteDoc(doc(db, 'comodatos', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `comodatos/${safeId}`);
  }
}

export async function clearAllComodatosFS(ids: string[]): Promise<void> {
  const ops = ids.map((id) => (batch: ReturnType<typeof writeBatch>) =>
    batch.delete(doc(db, 'comodatos', sanitizeId(id, 'com')))
  );
  await commitBatchChunked(ops, 'comodatos');
}

export async function upsertClientFS(
  cli: ClientRecord,
  ownerUid: string,
  memberUids: string[],
  isEdit: boolean
): Promise<void> {
  const payload = buildClientCreatePayload(cli, ownerUid, memberUids);
  const ref = doc(db, 'clients', payload.id);
  try {
    const snap = isEdit ? null : await getDoc(ref);
    if (isEdit || snap?.exists()) {
      await updateDoc(ref, {
        nb: payload.nb,
        descricao: payload.descricao,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `clients/${payload.id}`);
  }
}

export async function importClientsBatchFS(
  upserts: Array<{ record: ClientRecord; isEdit: boolean }>,
  ownerUid: string,
  memberUids: string[]
): Promise<void> {
  const safeOwner = sanitizeId(ownerUid, 'usr');
  let existingClientIds = new Set<string>();
  try {
    const snap = await getDocs(
      query(collection(db, 'clients'), where('ownerUid', '==', safeOwner))
    );
    existingClientIds = new Set(snap.docs.map((d) => d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'clients');
  }

  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = upserts.map(
    ({ record, isEdit }) => {
      const payload = buildClientCreatePayload(record, ownerUid, memberUids);
      const ref = doc(db, 'clients', payload.id);
      if (isEdit || existingClientIds.has(payload.id)) {
        return (batch) =>
          batch.update(ref, {
            nb: payload.nb,
            descricao: payload.descricao,
            updatedAt: serverTimestamp(),
          });
      }
      return (batch) => batch.set(ref, payload);
    }
  );
  await commitBatchChunked(ops, 'clients');
}

export async function deleteClientFS(id: string): Promise<void> {
  const safeId = sanitizeId(id, 'cli');
  try {
    await deleteDoc(doc(db, 'clients', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `clients/${safeId}`);
  }
}

export async function clearAllClientsFS(ids: string[]): Promise<void> {
  const ops = ids.map((id) => (batch: ReturnType<typeof writeBatch>) =>
    batch.delete(doc(db, 'clients', sanitizeId(id, 'cli')))
  );
  await commitBatchChunked(ops, 'clients');
}

export async function replaceWorkspaceStateFS(
  newState: AppState,
  currentState: AppState,
  ownerUid: string,
  memberUids: string[],
  includeOperationalLists = true
): Promise<void> {
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const safeOwner = sanitizeId(ownerUid, 'usr');

  const colsToClear = ['collaborators', 'demands', 'completedLogs'];
  if (includeOperationalLists) {
    colsToClear.push('comodatos', 'clients');
  }

  const existingIdsByCol: Record<string, Set<string>> = {};
  try {
    const snaps = await Promise.all(
      colsToClear.map((colName) =>
        getDocs(query(collection(db, colName), where('ownerUid', '==', safeOwner)))
      )
    );
    colsToClear.forEach((colName, idx) => {
      const ids = new Set<string>(snaps[idx].docs.map((d) => d.id));
      existingIdsByCol[colName] = ids;
      ids.forEach((id) => {
        ops.push((batch) => batch.delete(doc(db, colName, id)));
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'settings/dashboard');
  }

  // Also ensure any local-only IDs aren't missed if they exist
  const collectExtraDelete = (colName: string, ids: string[]) => {
    const known = existingIdsByCol[colName] || new Set<string>();
    ids.forEach((id) => {
      if (!known.has(id)) {
        ops.push((batch) => batch.delete(doc(db, colName, id)));
      }
    });
  };
  collectExtraDelete('collaborators', currentState.cs.map((c) => sanitizeId(c.id, 'colab')));
  collectExtraDelete('demands', currentState.ds.map((d) => sanitizeId(d.id, 'dem')));
  collectExtraDelete('completedLogs', (currentState.logs || []).map((l) => sanitizeId(l.id, 'log')));
  if (includeOperationalLists) {
    collectExtraDelete('comodatos', (currentState.comodatos || []).map((c) => sanitizeId(c.id, 'com')));
    collectExtraDelete('clients', (currentState.clients || []).map((c) => sanitizeId(c.id, 'cli')));
  }

  // Upsert settings without overwriting immutable createdAt on existing doc
  const settingsRef = doc(db, 'settings', 'dashboard');
  let settingsExists = false;
  try {
    const settingsSnap = await getDoc(settingsRef);
    settingsExists = settingsSnap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/dashboard');
  }

  if (settingsExists) {
    ops.push((batch) =>
      batch.update(settingsRef, {
        ...buildSettingsFields(newState.t),
        updatedAt: serverTimestamp(),
      })
    );
  } else {
    ops.push((batch) =>
      batch.set(settingsRef, {
        ...buildSettingsFields(newState.t),
        ownerUid: safeOwner,
        memberUids: sanitizeMemberUids(memberUids, ownerUid),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  // Recreate items
  newState.cs.forEach((c, idx) => {
    const payload = buildCollaboratorCreatePayload(c, idx, ownerUid, memberUids);
    ops.push((batch) => batch.set(doc(db, 'collaborators', payload.id), payload));
  });
  newState.ds.forEach((d) => {
    const payload = buildDemandCreatePayload(d, ownerUid, memberUids);
    ops.push((batch) => batch.set(doc(db, 'demands', payload.id), payload));
  });
  (newState.logs || []).forEach((l) => {
    const payload = buildCompletedLogCreatePayload(l, ownerUid, memberUids);
    ops.push((batch) => batch.set(doc(db, 'completedLogs', payload.id), payload));
  });
  if (includeOperationalLists) {
    (newState.comodatos || []).forEach((c) => {
      const payload = buildComodatoCreatePayload(c, ownerUid, memberUids);
      ops.push((batch) => batch.set(doc(db, 'comodatos', payload.id), payload));
    });
    (newState.clients || []).forEach((c) => {
      const payload = buildClientCreatePayload(c, ownerUid, memberUids);
      ops.push((batch) => batch.set(doc(db, 'clients', payload.id), payload));
    });
  }

  await commitBatchChunked(ops, 'settings/dashboard');
}

export async function resetExpiredDemandsFS(
  expiredDemands: Demand[],
  newLogs: CompletedActivityLog[],
  ownerUid: string,
  memberUids: string[]
): Promise<void> {
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const safeOwner = sanitizeId(ownerUid, 'usr');

  let existingLogIds = new Set<string>();
  let existingDemandIds = new Set<string>();
  try {
    const [logsSnap, demandsSnap] = await Promise.all([
      getDocs(query(collection(db, 'completedLogs'), where('ownerUid', '==', safeOwner))),
      getDocs(query(collection(db, 'demands'), where('ownerUid', '==', safeOwner))),
    ]);
    existingLogIds = new Set(logsSnap.docs.map((d) => d.id));
    existingDemandIds = new Set(demandsSnap.docs.map((d) => d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'demands');
  }

  newLogs.forEach((log) => {
    const payload = buildCompletedLogCreatePayload(log, ownerUid, memberUids);
    const ref = doc(db, 'completedLogs', payload.id);
    if (existingLogIds.has(payload.id)) {
      ops.push((batch) =>
        batch.update(ref, {
          demandId: payload.demandId,
          colabIndex: payload.colabIndex,
          colabName: payload.colabName,
          colabColor: payload.colabColor,
          atividade: payload.atividade,
          frequencia: payload.frequencia,
          prioridade: payload.prioridade,
          horaInicio: payload.horaInicio,
          horaFim: payload.horaFim,
          duracao: payload.duracao,
          duracaoMinutos: payload.duracaoMinutos,
          dataConclusao: payload.dataConclusao,
          concluidoEm: payload.concluidoEm,
          obs: payload.obs,
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      ops.push((batch) => batch.set(ref, payload));
    }
  });

  expiredDemands.forEach((d) => {
    const safeId = sanitizeId(d.id, 'dem');
    if (existingDemandIds.has(safeId)) {
      ops.push((batch) =>
        batch.update(doc(db, 'demands', safeId), {
          s: 'nao',
          obs: '',
          concluidoEm: '',
          dataConclusao: '',
          updatedAt: serverTimestamp(),
        })
      );
    }
  });

  if (ops.length > 0) {
    await commitBatchChunked(ops, 'demands');
  }
}

async function propagateMemberUidsAcrossWorkspace(nextMemberUids: string[]): Promise<void> {
  const collections = ['collaborators', 'demands', 'completedLogs', 'comodatos', 'clients'];
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  ops.push((batch) =>
    batch.update(doc(db, 'settings', 'dashboard'), {
      memberUids: nextMemberUids,
      updatedAt: serverTimestamp(),
    })
  );

  for (const colName of collections) {
    try {
      const snap = await getDocs(collection(db, colName));
      snap.docs.forEach((d) => {
        ops.push((batch) =>
          batch.update(d.ref, {
            memberUids: nextMemberUids,
            updatedAt: serverTimestamp(),
          })
        );
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, colName);
    }
  }

  await commitBatchChunked(ops, 'teamMembers');
}

export async function addTeamMemberFS(
  targetUid: string,
  label: string,
  addedByUid: string,
  currentMemberUids: string[]
): Promise<void> {
  const safeUid = sanitizeId(targetUid.trim(), 'usr');
  const cleanLabel = truncateStr(label.trim() || 'Colaborador', BLUEPRINT_LIMITS.displayNameMax);

  try {
    await setDoc(doc(db, 'teamMembers', safeUid), {
      uid: safeUid,
      label: cleanLabel,
      role: 'colab',
      addedByUid: sanitizeId(addedByUid, 'usr'),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `teamMembers/${safeUid}`);
  }

  const nextMemberUids = sanitizeMemberUids([...currentMemberUids, safeUid], addedByUid);
  await propagateMemberUidsAcrossWorkspace(nextMemberUids);
}

export async function removeTeamMemberFS(
  targetUid: string,
  addedByUid: string,
  currentMemberUids: string[]
): Promise<void> {
  const safeUid = sanitizeId(targetUid.trim(), 'usr');
  try {
    await deleteDoc(doc(db, 'teamMembers', safeUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `teamMembers/${safeUid}`);
  }

  const nextMemberUids = sanitizeMemberUids(
    currentMemberUids.filter((id) => id !== safeUid),
    addedByUid
  );
  await propagateMemberUidsAcrossWorkspace(nextMemberUids);
}
