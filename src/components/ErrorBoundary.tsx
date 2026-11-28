import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { firebaseConfig } from '../firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isQuotaError: boolean;
  isDailyReadQuotaError: boolean;
  isPermissionError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      isQuotaError: false,
      isDailyReadQuotaError: false,
      isPermissionError: false,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const raw = error?.message || 'Erro inesperado na aplicação.';
    let parsedMessage = raw;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.error === 'string') {
        parsedMessage = `${parsed.error} (Operação: ${parsed.operationType || '-'} · Caminho: ${parsed.path || '-'})`;
      }
    } catch {
      // plain string error
    }

    const lower = parsedMessage.toLowerCase();
    return {
      hasError: true,
      errorMessage: parsedMessage,
      isQuotaError: lower.includes('quota exceeded'),
      isDailyReadQuotaError: parsedMessage.includes(
        "Quota exceeded for quota metric 'Free daily read units per project (free tier database)'"
      ),
      isPermissionError:
        lower.includes('missing or insufficient permissions') ||
        lower.includes('permission_denied'),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      const upgradeUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;

      return (
        <div className="min-h-screen bg-[#eef3f9] dark:bg-[#0e1623] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white dark:bg-slate-800 rounded-2xl border border-red-200 dark:border-red-900 shadow-xl p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Erro de Conexão ou Permissão no Banco de Dados
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Projeto Firebase: <span className="font-mono">{firebaseConfig.projectId}</span>
                </p>
              </div>
            </div>

            {this.state.isQuotaError ? (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                <p className="font-bold">Cota gratuita diária do Firestore atingida.</p>
                <p>
                  A cota é redefinida no próximo dia. Consulte os limites do plano Spark na seção Enterprise Edition em firebase.google.com/pricing#cloud-firestore.
                </p>
                {this.state.isDailyReadQuotaError && (
                  <a
                    href={upgradeUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block font-bold underline text-[#0d3b73] dark:text-blue-300"
                  >
                    Abrir painel de atualização no Firebase Console
                  </a>
                )}
              </div>
            ) : this.state.isPermissionError ? (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-300">
                Permissão insuficiente para executar esta operação no Firestore. Verifique as regras de segurança publicadas no Firebase.
              </div>
            ) : null}

            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-300 break-words max-h-40 overflow-y-auto">
              {this.state.errorMessage}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0d3b73] hover:bg-[#0a2e5c] text-white text-xs font-bold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Recarregar Aplicação</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
