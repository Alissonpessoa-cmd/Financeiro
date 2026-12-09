import React, { useMemo, useState } from 'react';
import {
  Package,
  Plus,
  Check,
  X,
  Search,
  Download,
  Trash2,
  Edit3,
  Hash,
  Truck,
  Calendar,
  MapPin,
  UserCheck,
  Filter,
} from 'lucide-react';
import { ClientRecord, ComodatoOperationType, ComodatoRecord } from '../types';
import { exportComodatosToCSV, formatDate, getTodayYYYYMMDD } from '../utils';

interface ComodatoTabProps {
  records: ComodatoRecord[];
  clients: ClientRecord[];
  onSaveRecord: (data: Omit<ComodatoRecord, 'id' | 'criadoEm'>, editId?: string) => void;
  onDeleteRecord: (id: string) => void;
  onClearRecords?: () => void;
  canEdit?: boolean;
  canDelete?: boolean;
}

const OPERATION_TYPES: ComodatoOperationType[] = ['Empréstimo', 'Venda', 'Recolha'];

const EQUIPMENT_SUGGESTIONS = [
  'Freezer',
  'Cervejeira',
  'Chopeira',
  'Mesa / Cadeira',
  'Caixa Térmica',
  'Garrafeira de Litrinho 300ml',
  'Garrafeira de Litrão 1L',
  'Garrafeira de 600ml',
  'Garrafeira de 600ml Verde',
];

const OPERATION_BADGE: Record<ComodatoOperationType, string> = {
  'Empréstimo': 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/60',
  'Venda': 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
  'Recolha': 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
};

export const ComodatoTab: React.FC<ComodatoTabProps> = ({
  records,
  clients,
  onSaveRecord,
  onDeleteRecord,
  onClearRecords,
  canEdit = true,
  canDelete = false,
}) => {
  const showActionsColumn = canEdit || canDelete;
  const [tipoOperacao, setTipoOperacao] = useState<ComodatoOperationType>('Empréstimo');
  const [data, setData] = useState<string>(getTodayYYYYMMDD());
  const [mapa, setMapa] = useState('');
  const [motorista, setMotorista] = useState('');
  const [placa, setPlaca] = useState('');
  const [nb, setNb] = useState('');
  const [cliente, setCliente] = useState('');
  const [quantidade, setQuantidade] = useState<string>('');
  const [tipoEquipamento, setTipoEquipamento] = useState('Freezer');
  const [isCustomEquipment, setIsCustomEquipment] = useState(false);
  const [observacao, setObservacao] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [operationFilter, setOperationFilter] = useState<ComodatoOperationType | 'all'>('all');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const clientByNb = useMemo(() => {
    const map = new Map<string, ClientRecord>();
    clients.forEach((c) => {
      const key = c.nb.trim().toLowerCase();
      if (key) map.set(key, c);
    });
    return map;
  }, [clients]);

  const matchedClient = useMemo(() => {
    const key = nb.trim().toLowerCase();
    return key ? clientByNb.get(key) || null : null;
  }, [nb, clientByNb]);

  const showFeedback = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => {
      setFeedbackMsg((curr) => (curr === msg ? null : curr));
    }, 3000);
  };

  const resetForm = () => {
    setEditingId(null);
    setTipoOperacao('Empréstimo');
    setData(getTodayYYYYMMDD());
    setMapa('');
    setMotorista('');
    setPlaca('');
    setNb('');
    setCliente('');
    setQuantidade('');
    setTipoEquipamento('Freezer');
    setIsCustomEquipment(false);
    setObservacao('');
  };

  const handleNbChange = (value: string) => {
    setNb(value);
    const key = value.trim().toLowerCase();
    if (key) {
      const found = clientByNb.get(key);
      if (found) {
        setCliente(found.descricao);
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedCliente = (cliente.trim() || matchedClient?.descricao || '').trim();
    if (!mapa.trim()) {
      alert('Informe o número/código do Mapa do Carro.');
      return;
    }
    if (!motorista.trim()) {
      alert('Informe o nome do Motorista.');
      return;
    }
    if (!placa.trim()) {
      alert('Informe a Placa do carro.');
      return;
    }
    if (!resolvedCliente) {
      alert('Informe o NB cadastrado ou a Descrição do Cliente.');
      return;
    }
    const parsedQuantidade = parseInt(quantidade, 10);
    if (!Number.isFinite(parsedQuantidade) || parsedQuantidade < 1 || parsedQuantidade > 99999) {
      alert('Informe a Quantidade manualmente (entre 1 e 99999).');
      return;
    }

    onSaveRecord(
      {
        tipoOperacao,
        data: data || getTodayYYYYMMDD(),
        mapa: mapa.trim(),
        motorista: motorista.trim(),
        placa: placa.trim().toUpperCase(),
        nb: nb.trim(),
        cliente: resolvedCliente,
        quantidade: parsedQuantidade,
        tipoEquipamento: tipoEquipamento.trim() || 'Freezer',
        observacao: observacao.trim(),
      },
      editingId || undefined
    );

    showFeedback(
      editingId
        ? `Registro de ${tipoOperacao} atualizado com sucesso!`
        : `${tipoOperacao} registrado com sucesso!`
    );
    resetForm();
  };

  const handleEditRow = (rec: ComodatoRecord) => {
    setEditingId(rec.id);
    setTipoOperacao(rec.tipoOperacao || 'Empréstimo');
    setData(rec.data || getTodayYYYYMMDD());
    setMapa(rec.mapa || '');
    setMotorista(rec.motorista || '');
    setPlaca(rec.placa || '');
    setNb(rec.nb || '');
    setCliente(rec.cliente || '');
    const eq = rec.tipoEquipamento || 'Freezer';
    setQuantidade(String(rec.quantidade || 1));
    setTipoEquipamento(eq);
    setIsCustomEquipment(!EQUIPMENT_SUGGESTIONS.includes(eq));
    setObservacao(rec.observacao || '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records
      .filter((r) => {
        if (operationFilter !== 'all' && r.tipoOperacao !== operationFilter) return false;
        if (dateFilter && r.data !== dateFilter) return false;
        if (q) {
          const hay = [
            r.mapa,
            r.motorista,
            r.placa,
            r.nb,
            r.cliente,
            r.tipoEquipamento,
            r.observacao,
            r.tipoOperacao,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const dCmp = (b.data || '').localeCompare(a.data || '');
        if (dCmp !== 0) return dCmp;
        return (b.criadoEm || '').localeCompare(a.criadoEm || '');
      });
  }, [records, operationFilter, dateFilter, search]);

  const stats = useMemo(() => {
    let emprestimos = 0;
    let vendas = 0;
    let recolhas = 0;
    let totalEquipamentos = 0;

    filteredRecords.forEach((r) => {
      if (r.tipoOperacao === 'Empréstimo') emprestimos += 1;
      else if (r.tipoOperacao === 'Venda') vendas += 1;
      else if (r.tipoOperacao === 'Recolha') recolhas += 1;
      totalEquipamentos += Number(r.quantidade) || 0;
    });

    return {
      total: filteredRecords.length,
      emprestimos,
      vendas,
      recolhas,
      totalEquipamentos,
    };
  }, [filteredRecords]);

  return (
    <div className="space-y-5">
      {/* Feedback Banner */}
      {feedbackMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackMsg(null)}
            className="text-xs underline opacity-75 hover:opacity-100 cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* 1. Summary KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 shadow-xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Total Movimentações
          </p>
          <p className="text-2xl font-black text-slate-900 dark:text-white tabular-nums mt-0.5">
            {stats.total}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-blue-200 dark:border-blue-900/60 p-3.5 shadow-xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
            Empréstimos
          </p>
          <p className="text-2xl font-black text-blue-700 dark:text-blue-300 tabular-nums mt-0.5">
            {stats.emprestimos}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-emerald-200 dark:border-emerald-900/60 p-3.5 shadow-xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            Vendas
          </p>
          <p className="text-2xl font-black text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
            {stats.vendas}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-amber-200 dark:border-amber-900/60 p-3.5 shadow-xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
            Recolhas
          </p>
          <p className="text-2xl font-black text-amber-700 dark:text-amber-300 tabular-nums mt-0.5">
            {stats.recolhas}
          </p>
        </div>
        <div className="col-span-2 sm:col-span-1 bg-white dark:bg-slate-800 rounded-xl border border-indigo-200 dark:border-indigo-900/60 p-3.5 shadow-xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            Qtd. Equipamentos
          </p>
          <p className="text-2xl font-black text-indigo-700 dark:text-indigo-300 tabular-nums mt-0.5">
            {stats.totalEquipamentos}
          </p>
        </div>
      </div>

      {/* 2. Formulário de Cadastro / Edição */}
      {canEdit && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
        <div className="bg-gradient-to-r from-[#0d3b73] via-[#124d94] to-[#1a64b5] px-5 py-4 text-white flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Package className="w-5 h-5 text-blue-200 shrink-0" />
              <h2 className="text-sm sm:text-base font-extrabold tracking-wide uppercase">
                {editingId ? 'Editar Movimentação de Comodato' : 'Controle de Comodatos, Vendas & Recolhas'}
              </h2>
            </div>
            <p className="text-xs text-blue-100 mt-0.5">
              Digite o NB para vincular automaticamente a descrição do cliente cadastrado.
            </p>
          </div>

          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancelar Edição</span>
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Tipo de Operação + Data + Mapa + Motorista + Placa */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Tipo de Operação *
              </label>
              <select
                value={tipoOperacao}
                onChange={(e) => setTipoOperacao(e.target.value as ComodatoOperationType)}
                className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
              >
                {OPERATION_TYPES.map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Data *
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="date"
                  value={data}
                  onChange={(e) => setData(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs font-mono font-bold rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Mapa do Carro *
              </label>
              <div className="relative">
                <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={mapa}
                  onChange={(e) => setMapa(e.target.value)}
                  placeholder="Ex: 1045"
                  className="w-full pl-9 pr-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Motorista *
              </label>
              <input
                type="text"
                value={motorista}
                onChange={(e) => setMotorista(e.target.value)}
                placeholder="Nome do motorista"
                className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Placa do Carro *
              </label>
              <div className="relative">
                <Truck className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={placa}
                  onChange={(e) => setPlaca(e.target.value.toUpperCase())}
                  placeholder="ABC-1234"
                  className="w-full pl-9 pr-3 py-2 text-xs font-mono font-bold uppercase rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  required
                />
              </div>
            </div>
          </div>

          {/* NB + Descrição do Cliente (Auto-link) + Qtd + Equipamento + Observação */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-start">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                NB (Cliente)
              </label>
              <div className="relative">
                <Hash className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={nb}
                  onChange={(e) => handleNbChange(e.target.value)}
                  placeholder="Ex: 1"
                  className="w-full pl-9 pr-3 py-2 text-xs font-mono font-bold rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="sm:col-span-4">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between gap-2">
                <span>Descrição do Cliente *</span>
                {matchedClient && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400">
                    <UserCheck className="w-3 h-3" />
                    Vinculado pelo NB
                  </span>
                )}
              </label>
              <input
                type="text"
                value={cliente}
                onChange={(e) => setCliente(e.target.value)}
                placeholder="Preenchido automaticamente pelo NB ou digite..."
                className={`w-full px-3 py-2 text-xs font-semibold rounded-xl border bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                  matchedClient
                    ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-50/40 dark:bg-emerald-950/20'
                    : 'border-slate-300 dark:border-slate-600'
                }`}
                required
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Quantidade *
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={quantidade}
                onChange={(e) => {
                  const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 5);
                  setQuantidade(digitsOnly);
                }}
                placeholder="Digite a qtd..."
                className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>

            <div className="sm:col-span-4">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Tipo de Equipamento *
              </label>
              {isCustomEquipment ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={tipoEquipamento}
                    onChange={(e) => setTipoEquipamento(e.target.value)}
                    placeholder="Digite o tipo de equipamento..."
                    className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setIsCustomEquipment(false);
                      setTipoEquipamento(EQUIPMENT_SUGGESTIONS[0]);
                    }}
                    title="Voltar para a lista de equipamentos"
                    className="px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold shrink-0 cursor-pointer"
                  >
                    Lista
                  </button>
                </div>
              ) : (
                <select
                  value={
                    EQUIPMENT_SUGGESTIONS.includes(tipoEquipamento)
                      ? tipoEquipamento
                      : EQUIPMENT_SUGGESTIONS[0]
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__custom__') {
                      setIsCustomEquipment(true);
                      setTipoEquipamento('');
                    } else {
                      setTipoEquipamento(val);
                    }
                  }}
                  className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
                  required
                >
                  {EQUIPMENT_SUGGESTIONS.map((eq) => (
                    <option key={eq} value={eq}>
                      {eq}
                    </option>
                  ))}
                  <option value="__custom__">Outro (digitar)...</option>
                </select>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-end">
            <div className="sm:col-span-9">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Observação (Opcional)
              </label>
              <input
                type="text"
                value={observacao}
                onChange={(e) => setObservacao(e.target.value)}
                placeholder="Detalhes adicionais sobre o comodato, venda ou recolha..."
                className="w-full px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="sm:col-span-3">
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold shadow-sm transition-all active:scale-[0.98] cursor-pointer"
              >
                {editingId ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                <span>{editingId ? 'Salvar Alterações' : 'Registrar Movimentação'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
      )}

      {/* 3. Tabela de Registros */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
        <div className="bg-slate-100 dark:bg-slate-750 px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h3 className="text-sm font-extrabold text-[#0d3b73] dark:text-blue-300 uppercase tracking-wide">
              Registros de Comodato / Venda / Recolha
            </h3>
            <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950/70 text-[#0d3b73] dark:text-blue-300 tabular-nums">
              {filteredRecords.length} {filteredRecords.length === 1 ? 'registro' : 'registros'}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => exportComodatosToCSV(filteredRecords)}
              disabled={filteredRecords.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exportar CSV</span>
            </button>

            {canDelete && onClearRecords && records.length > 0 && (
              <button
                type="button"
                onClick={onClearRecords}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpar Registros</span>
              </button>
            )}
          </div>
        </div>

        {/* Search & Filters */}
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/60 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por mapa do carro, motorista, placa, NB, cliente..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Filter className="w-3.5 h-3.5" />
              Operação:
            </span>
            {(['all', ...OPERATION_TYPES] as const).map((op) => (
              <button
                key={op}
                type="button"
                onClick={() => setOperationFilter(op)}
                className={`px-2.5 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
                  operationFilter === op
                    ? 'bg-[#1e6fc4] text-white shadow-2xs'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {op === 'all' ? 'Todos' : op}
              </button>
            ))}

            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              title="Filtrar por data"
              className="px-2.5 py-1.5 text-xs font-mono font-bold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Limpar data
              </button>
            )}
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#0d3b73] text-white border-b border-slate-300 dark:border-slate-700">
                <th className="py-2.5 px-3.5 font-bold whitespace-nowrap">Data</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap">Operação</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mapa do Carro</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap">Motorista</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap">Placa</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap">NB</th>
                <th className="py-2.5 px-3 font-bold min-w-[180px]">Cliente</th>
                <th className="py-2.5 px-3 font-bold text-center whitespace-nowrap">Qtd</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap">Equipamento</th>
                <th className="py-2.5 px-3 font-bold min-w-[160px]">Observação</th>
                {showActionsColumn && (
                  <th className="py-2.5 px-3.5 font-bold text-right whitespace-nowrap no-print">Ações</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={showActionsColumn ? 11 : 10} className="py-12 text-center text-slate-400 dark:text-slate-500">
                    <Package className="w-10 h-10 mx-auto mb-2.5 opacity-30" />
                    <p className="text-sm font-bold text-slate-600 dark:text-slate-300">
                      Nenhuma movimentação de comodato registrada.
                    </p>
                    {canEdit && (
                      <p className="text-xs mt-1">
                        Preencha o formulário acima para registrar empréstimos, vendas ou recolhas.
                      </p>
                    )}
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec, idx) => (
                  <tr
                    key={rec.id}
                    className={`hover:bg-slate-50 dark:hover:bg-slate-750/60 transition-colors ${
                      idx % 2 === 1 ? 'bg-slate-50/40 dark:bg-slate-800/40' : ''
                    }`}
                  >
                    <td className="py-2.5 px-3.5 font-mono font-semibold whitespace-nowrap tabular-nums">
                      {formatDate(rec.data)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                          OPERATION_BADGE[rec.tipoOperacao] || OPERATION_BADGE['Empréstimo']
                        }`}
                      >
                        {rec.tipoOperacao}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                      {rec.mapa}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {rec.motorista}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold uppercase text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {rec.placa}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {rec.nb ? (
                        <span className="font-mono font-extrabold text-[#0d3b73] dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 rounded border border-blue-200/70 dark:border-blue-800/60">
                          {rec.nb}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                      {rec.cliente}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono font-extrabold tabular-nums">
                      {rec.quantidade}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {rec.tipoEquipamento}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                      {rec.observacao || <span className="text-slate-400">—</span>}
                    </td>
                    {showActionsColumn && (
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap no-print">
                        <div className="flex items-center justify-end gap-1">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleEditRow(rec)}
                              title="Editar registro"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => onDeleteRecord(rec.id)}
                              title="Excluir registro"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
