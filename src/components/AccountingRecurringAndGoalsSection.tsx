import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Edit3,
  LayoutGrid,
  List,
  Plus,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCOUNTING_ENTRY_CATEGORY_LABELS,
  ACCOUNTING_GOAL_TYPE_LABELS,
  ACCOUNTING_PAYMENT_METHOD_LABELS,
  ACCOUNTING_RECURRING_DIRECTION_LABELS,
  ACCOUNTING_RECURRING_FREQUENCY_LABELS,
  AccountingAccount,
  AccountingCompany,
  AccountingEntry,
  AccountingEntryCategory,
  AccountingGoal,
  AccountingGoalType,
  AccountingPaymentMethod,
  AccountingRecurring,
  AccountingRecurringDirection,
  AccountingRecurringFrequency,
  CurrencyCode,
  isOwnRecord,
  SCHEMA_LIMITS,
} from '../types/tender';
import {
  AccountingGoalInput,
  AccountingRecurringInput,
} from '../services/firestoreService';
import { computeCashflowDashboardSummary, CURRENCIES } from '../lib/accountingUtils';
import {
  formatCurrency,
  formatTurkishDate,
  getTodayDateStr,
} from '../lib/trackingAndCalendar';
import { trEquals } from '../lib/turkishSearch';

interface AccountingRecurringAndGoalsSectionProps {
  currentUid: string;
  isAdmin?: boolean;
  recurring: AccountingRecurring[];
  goals: AccountingGoal[];
  entries: AccountingEntry[];
  accounts: AccountingAccount[];
  companies: AccountingCompany[];
  canManageAccounting: boolean;
  onSaveRecurring: (data: AccountingRecurringInput, editingId?: string) => Promise<void>;
  onProcessRecurring: (rec: AccountingRecurring) => Promise<void>;
  onDeleteRecurring: (rec: AccountingRecurring) => Promise<void>;
  onSaveGoal: (data: AccountingGoalInput, editingId?: string) => Promise<void>;
  onAdjustGoalAmount: (goal: AccountingGoal, nextAmount: number) => Promise<void>;
  onDeleteGoal: (goal: AccountingGoal) => Promise<void>;
}

type GoalsViewMode = 'cards' | 'list';
const GOALS_VIEW_MODE_KEY = 'tiniatech_accounting_goals_view_mode';

function loadInitialGoalsViewMode(): GoalsViewMode {
  try {
    const saved = localStorage.getItem(GOALS_VIEW_MODE_KEY);
    return saved === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
}

export const AccountingRecurringAndGoalsSection: React.FC<
  AccountingRecurringAndGoalsSectionProps
> = ({
  currentUid,
  isAdmin = false,
  recurring,
  goals,
  entries,
  accounts,
  companies,
  canManageAccounting,
  onSaveRecurring,
  onProcessRecurring,
  onDeleteRecurring,
  onSaveGoal,
  onAdjustGoalAmount,
  onDeleteGoal,
}) => {
  const todayStr = getTodayDateStr();
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [goalsViewMode, setGoalsViewMode] = useState<GoalsViewMode>(() =>
    loadInitialGoalsViewMode()
  );
  const handleChangeGoalsViewMode = (mode: GoalsViewMode) => {
    setGoalsViewMode(mode);
    try {
      localStorage.setItem(GOALS_VIEW_MODE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  };

  // Recurring modal state
  const [recModalOpen, setRecModalOpen] = useState(false);
  const [editingRec, setEditingRec] = useState<AccountingRecurring | null>(null);
  const [recDirection, setRecDirection] = useState<AccountingRecurringDirection>('gider');
  const [recTitle, setRecTitle] = useState('');
  const [recCategory, setRecCategory] = useState<AccountingEntryCategory>('kira_aidat');
  const [recCompanyName, setRecCompanyName] = useState('');
  const [recAccountId, setRecAccountId] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recVatRate, setRecVatRate] = useState('0');
  const [recCurrency, setRecCurrency] = useState<CurrencyCode>('TRY');
  const [recFrequency, setRecFrequency] = useState<AccountingRecurringFrequency>('aylik');
  const [recNextDueDate, setRecNextDueDate] = useState(todayStr);
  const [recInstallments, setRecInstallments] = useState('0');
  const [recMethod, setRecMethod] = useState<AccountingPaymentMethod>('banka_havale');
  const [recActive, setRecActive] = useState(true);
  const [recNotes, setRecNotes] = useState('');
  const [recSubmitting, setRecSubmitting] = useState(false);

  // Goal modal state
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<AccountingGoal | null>(null);
  const [goalType, setGoalType] = useState<AccountingGoalType>('butce_limiti');
  const [goalTitle, setGoalTitle] = useState('');
  const [goalCategory, setGoalCategory] = useState<AccountingEntryCategory>('yakit_ulasim');
  const [goalAccountId, setGoalAccountId] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalCurrent, setGoalCurrent] = useState('0');
  const [goalCurrency, setGoalCurrency] = useState<CurrencyCode>('TRY');
  const [goalDate, setGoalDate] = useState('');
  const [goalNotes, setGoalNotes] = useState('');
  const [goalSubmitting, setGoalSubmitting] = useState(false);

  // Compute current month spend per currency+category for budget limits
  const goalProgressByCurrency = useMemo(() => {
    const map = new Map<string, { spentOrSaved: number; pct: number; isExceeded: boolean }>();
    for (const cur of CURRENCIES) {
      const summary = computeCashflowDashboardSummary(entries, recurring, goals, cur, todayStr);
      for (const item of summary.goalProgress) {
        map.set(item.goal.id, {
          spentOrSaved: item.spentOrSaved,
          pct: item.percentage,
          isExceeded: item.isExceeded,
        });
      }
    }
    return map;
  }, [entries, recurring, goals, todayStr]);

  const openNewRecModal = () => {
    setEditingRec(null);
    setRecDirection('gider');
    setRecTitle('');
    setRecCategory('kira_aidat');
    setRecCompanyName('');
    setRecAccountId(accounts[0]?.id || '');
    setRecAmount('');
    setRecVatRate('0');
    setRecCurrency('TRY');
    setRecFrequency('aylik');
    setRecNextDueDate(todayStr);
    setRecInstallments('0');
    setRecMethod('banka_havale');
    setRecActive(true);
    setRecNotes('');
    setRecModalOpen(true);
  };

  const openEditRecModal = (rec: AccountingRecurring) => {
    setEditingRec(rec);
    setRecDirection(rec.direction);
    setRecTitle(rec.title);
    setRecCategory(rec.category);
    setRecCompanyName(rec.companyName);
    setRecAccountId(rec.accountId || '');
    setRecAmount(String(rec.amount));
    setRecVatRate(String(rec.vatRate ?? 0));
    setRecCurrency(rec.currency);
    setRecFrequency(rec.frequency);
    setRecNextDueDate(rec.nextDueDate);
    setRecInstallments(String(rec.remainingInstallments ?? 0));
    setRecMethod(rec.paymentMethod);
    setRecActive(rec.isActive);
    setRecNotes(rec.notes || '');
    setRecModalOpen(true);
  };

  const openNewGoalModal = () => {
    setEditingGoal(null);
    setGoalType('butce_limiti');
    setGoalTitle('');
    setGoalCategory('yakit_ulasim');
    setGoalAccountId('');
    setGoalTarget('');
    setGoalCurrent('0');
    setGoalCurrency('TRY');
    setGoalDate('');
    setGoalNotes('');
    setGoalModalOpen(true);
  };

  const openEditGoalModal = (g: AccountingGoal) => {
    setEditingGoal(g);
    setGoalType(g.goalType);
    setGoalTitle(g.title);
    setGoalCategory(g.category);
    setGoalAccountId(g.linkedAccountId || '');
    setGoalTarget(String(g.targetAmount));
    setGoalCurrent(String(g.currentAmount));
    setGoalCurrency(g.currency);
    setGoalDate(g.targetDate || '');
    setGoalNotes(g.notes || '');
    setGoalModalOpen(true);
  };

  const handleSubmitRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    const matchedComp = companies.find((c) => trEquals(c.name, recCompanyName));
    const matchedAcc = accounts.find((a) => a.id === recAccountId);
    setRecSubmitting(true);
    try {
      await onSaveRecurring(
        {
          direction: recDirection,
          title: recTitle.trim(),
          category: recCategory,
          companyId: matchedComp?.id || '',
          companyName: recCompanyName.trim() || 'Genel Kurum / Firma',
          accountId: matchedAcc?.id || '',
          accountName: matchedAcc?.name || '',
          amount: Math.max(0, Number(recAmount) || 0),
          vatRate: Math.max(0, Math.min(100, Number(recVatRate) || 0)),
          currency: recCurrency,
          frequency: recFrequency,
          nextDueDate: recNextDueDate,
          lastPaidDate: editingRec?.lastPaidDate || '',
          remainingInstallments: Math.max(0, Math.floor(Number(recInstallments) || 0)),
          paymentMethod: recMethod,
          isActive: recActive,
          notes: recNotes.trim(),
        },
        editingRec?.id
      );
      setRecModalOpen(false);
    } finally {
      setRecSubmitting(false);
    }
  };

  const handleSubmitGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    setGoalSubmitting(true);
    try {
      await onSaveGoal(
        {
          goalType,
          title: goalTitle.trim(),
          category: goalCategory,
          linkedAccountId: goalAccountId,
          targetAmount: Math.max(1, Number(goalTarget) || 1),
          currentAmount: Math.max(0, Number(goalCurrent) || 0),
          currency: goalCurrency,
          targetDate: goalDate,
          notes: goalNotes.trim(),
        },
        editingGoal?.id
      );
      setGoalModalOpen(false);
    } finally {
      setGoalSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* BÖLÜM 1: Düzenli Ödemeler, Abonelikler & Taksit Planları */}
      <div className="bg-white border border-[#DCE3EC] rounded-xl overflow-hidden">
        <div className="px-5 py-4 bg-[#F3F6FA] border-b border-[#DCE3EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <CalendarClock className="w-5 h-5 text-[#0066B3] shrink-0 mt-0.5" />
            <div>
              <h3 className="font-display text-sm font-bold text-[#0B2239]">
                Düzenli Ödemeler, Abonelikler &amp; Taksit Takibi ({recurring.length})
              </h3>
              <p className="text-xs text-[#4E5D6C]">
                Kira, SGK, maaş, kredi taksiti ve düzenli gelirleri tek tıkla kasa/bankaya işleyin.
              </p>
            </div>
          </div>

          {canManageAccounting && (
            <button
              type="button"
              onClick={openNewRecModal}
              className="min-h-[38px] px-3.5 inline-flex items-center gap-1.5 bg-[#0066B3] hover:bg-[#00508E] text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Düzenli Plan Ekle</span>
            </button>
          )}
        </div>

        {recurring.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#4E5D6C]">
            Henüz düzenli gelir/gider veya taksit planı oluşturulmamış.
          </div>
        ) : (
          <div className="divide-y divide-[#DCE3EC]">
            {recurring.map((rec) => {
              const isOverdue = rec.isActive && rec.nextDueDate < todayStr;
              const canDeleteOwn =
                Boolean(isAdmin) ||
                (canManageAccounting && (currentUid ? isOwnRecord(rec, currentUid) : true));
              return (
                <div
                  key={rec.id}
                  className="p-4 sm:px-5 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-[#F3F6FA]/40"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span
                        className={`font-bold ${
                          rec.direction === 'gelir' ? 'text-[#007A53]' : 'text-[#0B2239]'
                        }`}
                      >
                        {ACCOUNTING_RECURRING_DIRECTION_LABELS[rec.direction]}
                      </span>
                      <span className="text-[#868686]">·</span>
                      <span className="text-[#4E5D6C]">
                        {ACCOUNTING_ENTRY_CATEGORY_LABELS[rec.category]}
                      </span>
                      <span className="text-[#868686]">·</span>
                      <span className="font-mono text-[#0B2239]">
                        {ACCOUNTING_RECURRING_FREQUENCY_LABELS[rec.frequency]}
                      </span>
                      {!rec.isActive && (
                        <>
                          <span className="text-[#868686]">·</span>
                          <span className="text-[#868686] font-semibold">Duraklatıldı / Tamamlandı</span>
                        </>
                      )}
                    </div>
                    <div className="text-sm font-bold text-[#0B2239]">{rec.title}</div>
                    <div className="text-xs text-[#4E5D6C] flex flex-wrap gap-x-3 gap-y-1 font-mono tabular-nums">
                      <span>Kurum/Firma: {rec.companyName}</span>
                      <span>
                        Sonraki Vade:{' '}
                        <strong className={isOverdue ? 'text-red-700' : 'text-[#0B2239]'}>
                          {formatTurkishDate(rec.nextDueDate)}
                        </strong>
                      </span>
                      {rec.remainingInstallments > 0 && (
                        <span>Kalan Taksit: {rec.remainingInstallments}</span>
                      )}
                      {rec.accountName && <span>Hesap: {rec.accountName}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-right mr-1">
                      <div
                        className={`text-base font-mono font-bold tabular-nums ${
                          rec.direction === 'gelir' ? 'text-[#007A53]' : 'text-[#0B2239]'
                        }`}
                      >
                        {formatCurrency(rec.amount, rec.currency)}
                      </div>
                      <div className="text-[11px] text-[#4E5D6C]">
                        {ACCOUNTING_PAYMENT_METHOD_LABELS[rec.paymentMethod]}
                      </div>
                    </div>

                    {canManageAccounting && (
                      <>
                        {rec.isActive && (
                          <button
                            type="button"
                            disabled={processingId === rec.id}
                            onClick={async () => {
                              setProcessingId(rec.id);
                              try {
                                await onProcessRecurring(rec);
                              } finally {
                                setProcessingId(null);
                              }
                            }}
                            className="min-h-[36px] px-3 inline-flex items-center gap-1 bg-[#007A53] hover:bg-[#006344] text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{processingId === rec.id ? 'İşleniyor…' : 'Ödendi / İşle'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditRecModal(rec)}
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center border border-[#DCE3EC] rounded-lg text-[#4E5D6C] hover:text-[#0B2239] cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {canDeleteOwn && (
                          <button
                            type="button"
                            onClick={() => onDeleteRecurring(rec)}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center border border-[#DCE3EC] rounded-lg text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* BÖLÜM 2: Aylık Bütçe Limitleri & Rezerv / Vergi Hedefleri */}
      <div className="bg-white border border-[#DCE3EC] rounded-xl overflow-hidden">
        <div className="px-5 py-4 bg-[#F3F6FA] border-b border-[#DCE3EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Target className="w-5 h-5 text-[#007A53] shrink-0 mt-0.5" />
            <div>
              <h3 className="font-display text-sm font-bold text-[#0B2239]">
                Aylık Bütçe Limitleri ve Vergi / Rezerv Hedefleri ({goals.length})
              </h3>
              <p className="text-xs text-[#4E5D6C]">
                Kategori bazlı aylık harcama tavanları otomatik ölçülür; KDV/vergi rezerv hedeflerinize bakiye ayırın.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              className="flex items-center gap-1 p-1 bg-white border border-[#DCE3EC] rounded-lg shrink-0"
              role="group"
              aria-label="Bütçe ve Hedef Görünüm Seçeneği"
            >
              <button
                type="button"
                onClick={() => handleChangeGoalsViewMode('cards')}
                aria-pressed={goalsViewMode === 'cards'}
                className={`min-h-[32px] px-2.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  goalsViewMode === 'cards'
                    ? 'bg-[#0B2239] text-white'
                    : 'text-[#4E5D6C] hover:text-[#0B2239]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Kartlar</span>
              </button>
              <button
                type="button"
                onClick={() => handleChangeGoalsViewMode('list')}
                aria-pressed={goalsViewMode === 'list'}
                className={`min-h-[32px] px-2.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  goalsViewMode === 'list'
                    ? 'bg-[#0B2239] text-white'
                    : 'text-[#4E5D6C] hover:text-[#0B2239]'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>Liste</span>
              </button>
            </div>

            {canManageAccounting && (
              <button
                type="button"
                onClick={openNewGoalModal}
                className="min-h-[38px] px-3.5 inline-flex items-center gap-1.5 bg-[#007A53] hover:bg-[#006344] text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Bütçe / Hedef Ekle</span>
              </button>
            )}
          </div>
        </div>

        {goals.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#4E5D6C]">
            Henüz bütçe limiti veya birikim / vergi rezervi oluşturulmamış.
          </div>
        ) : goalsViewMode === 'list' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0B2239] text-slate-200 border-b border-[#DCE3EC] font-semibold">
                  <th className="py-3 px-4">Hedef / Bütçe Başlığı</th>
                  <th className="py-3 px-4">Tür &amp; Kategori</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Gerçekleşen</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Hedef Tutar</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">İlerleme</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">İşlemler</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EC]">
                {goals.map((g) => {
                  const prog = goalProgressByCurrency.get(g.id) || {
                    spentOrSaved: g.currentAmount,
                    pct:
                      g.targetAmount > 0
                        ? Math.round((g.currentAmount / g.targetAmount) * 100)
                        : 0,
                    isExceeded: false,
                  };
                  const canDeleteOwn =
                    Boolean(isAdmin) ||
                    (canManageAccounting && (currentUid ? isOwnRecord(g, currentUid) : true));
                  return (
                    <tr key={g.id} className="hover:bg-[#F3F6FA]/60">
                      <td className="py-3.5 px-4 font-bold text-[#0B2239]">{g.title}</td>
                      <td className="py-3.5 px-4 text-[#4E5D6C]">
                        <span className="font-semibold text-[#0066B3]">
                          {ACCOUNTING_GOAL_TYPE_LABELS[g.goalType]}
                        </span>
                        {g.goalType === 'butce_limiti'
                          ? ` · ${ACCOUNTING_ENTRY_CATEGORY_LABELS[g.category]}`
                          : ''}
                      </td>
                      <td
                        className={`py-3.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          prog.isExceeded ? 'text-red-700' : 'text-[#0B2239]'
                        }`}
                      >
                        {formatCurrency(prog.spentOrSaved, g.currency)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#4E5D6C] whitespace-nowrap">
                        {formatCurrency(g.targetAmount, g.currency)}
                      </td>
                      <td
                        className={`py-3.5 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                          prog.isExceeded
                            ? 'text-red-700'
                            : g.goalType === 'birikim_hedefi'
                            ? 'text-[#007A53]'
                            : 'text-[#0066B3]'
                        }`}
                      >
                        %{prog.pct}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {canManageAccounting ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {g.goalType === 'birikim_hedefi' && (
                              <button
                                type="button"
                                onClick={() => onAdjustGoalAmount(g, g.currentAmount + 1000)}
                                className="min-h-[32px] px-2 bg-white border border-[#DCE3EC] hover:bg-[#007A53]/10 text-[#007A53] text-[11px] font-mono font-semibold rounded cursor-pointer"
                              >
                                +1.000
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditGoalModal(g)}
                              aria-label="Hedefi Düzenle"
                              className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center border border-[#DCE3EC] bg-white hover:bg-[#F3F6FA] text-[#4E5D6C] hover:text-[#0B2239] rounded cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {canDeleteOwn && (
                              <button
                                type="button"
                                onClick={() => onDeleteGoal(g)}
                                aria-label="Hedefi Sil"
                                className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center border border-[#DCE3EC] bg-white text-red-700 hover:bg-red-50 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#868686]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-5">
            {goals.map((g) => {
              const prog = goalProgressByCurrency.get(g.id) || {
                spentOrSaved: g.currentAmount,
                pct: g.targetAmount > 0 ? Math.round((g.currentAmount / g.targetAmount) * 100) : 0,
                isExceeded: false,
              };
              const canDeleteOwn =
                Boolean(isAdmin) ||
                (canManageAccounting && (currentUid ? isOwnRecord(g, currentUid) : true));
              return (
                <div
                  key={g.id}
                  className="p-4 border border-[#DCE3EC] rounded-xl space-y-3 bg-[#F3F6FA]/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#0066B3]">
                        {ACCOUNTING_GOAL_TYPE_LABELS[g.goalType]}
                        {g.goalType === 'butce_limiti'
                          ? ` · ${ACCOUNTING_ENTRY_CATEGORY_LABELS[g.category]}`
                          : ''}
                      </div>
                      <h4 className="font-display text-sm font-bold text-[#0B2239] truncate mt-0.5">
                        {g.title}
                      </h4>
                    </div>
                    {canManageAccounting && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditGoalModal(g)}
                          className="p-1.5 text-[#4E5D6C] hover:text-[#0B2239] cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {canDeleteOwn && (
                          <button
                            type="button"
                            onClick={() => onDeleteGoal(g)}
                            className="p-1.5 text-red-700 hover:bg-red-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-baseline justify-between text-xs font-mono tabular-nums">
                    <span
                      className={`font-bold ${
                        prog.isExceeded ? 'text-red-700' : 'text-[#0B2239]'
                      }`}
                    >
                      {formatCurrency(prog.spentOrSaved, g.currency)}
                    </span>
                    <span className="text-[#4E5D6C]">
                      Hedef: {formatCurrency(g.targetAmount, g.currency)} ({prog.pct}%)
                    </span>
                  </div>

                  <div className="w-full h-2 bg-[#DCE3EC] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        prog.isExceeded
                          ? 'bg-red-600'
                          : g.goalType === 'birikim_hedefi'
                          ? 'bg-[#007A53]'
                          : 'bg-[#0066B3]'
                      }`}
                      style={{ width: `${Math.min(100, prog.pct)}%` }}
                    />
                  </div>

                  {g.goalType === 'birikim_hedefi' && canManageAccounting && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onAdjustGoalAmount(g, g.currentAmount + 5000)}
                        className="px-2.5 py-1 bg-white border border-[#DCE3EC] hover:bg-[#007A53]/10 text-[#007A53] text-[11px] font-mono font-semibold rounded cursor-pointer"
                      >
                        +5.000 {g.currency}
                      </button>
                      <button
                        type="button"
                        onClick={() => onAdjustGoalAmount(g, g.currentAmount + 1000)}
                        className="px-2.5 py-1 bg-white border border-[#DCE3EC] hover:bg-[#007A53]/10 text-[#007A53] text-[11px] font-mono font-semibold rounded cursor-pointer"
                      >
                        +1.000 {g.currency}
                      </button>
                      {g.currentAmount > 0 && (
                        <button
                          type="button"
                          onClick={() => onAdjustGoalAmount(g, Math.max(0, g.currentAmount - 1000))}
                          className="px-2.5 py-1 bg-white border border-[#DCE3EC] hover:bg-red-50 text-red-700 text-[11px] font-mono font-semibold rounded cursor-pointer"
                        >
                          -1.000 {g.currency}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Düzenli Plan Modal */}
      {recModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0B2239]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-xl border border-[#DCE3EC] overflow-hidden">
            <div className="px-5 py-4 bg-[#0B2239] text-white border-b-2 border-[#007A53] flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                {editingRec ? 'Düzenli Planı Düzenle' : 'Yeni Düzenli Ödeme / Gelir / Taksit'}
              </h3>
              <button
                type="button"
                onClick={() => setRecModalOpen(false)}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form
              onSubmit={handleSubmitRecurring}
              className="p-5 space-y-4 max-h-[82vh] overflow-y-auto"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">Yön</label>
                  <select
                    value={recDirection}
                    onChange={(e) =>
                      setRecDirection(e.target.value as AccountingRecurringDirection)
                    }
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm bg-white"
                  >
                    {(
                      Object.keys(
                        ACCOUNTING_RECURRING_DIRECTION_LABELS
                      ) as AccountingRecurringDirection[]
                    ).map((d) => (
                      <option key={d} value={d}>
                        {ACCOUNTING_RECURRING_DIRECTION_LABELS[d]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Kategori
                  </label>
                  <select
                    value={recCategory}
                    onChange={(e) =>
                      setRecCategory(e.target.value as AccountingEntryCategory)
                    }
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm bg-white"
                  >
                    {(
                      Object.keys(ACCOUNTING_ENTRY_CATEGORY_LABELS) as AccountingEntryCategory[]
                    ).map((cat) => (
                      <option key={cat} value={cat}>
                        {ACCOUNTING_ENTRY_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                  Plan Başlığı *
                </label>
                <input
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX}
                  placeholder="Örn: Merkez Ofis Kirası veya Ticari Taşıt Kredisi"
                  value={recTitle}
                  onChange={(e) => setRecTitle(e.target.value)}
                  className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Cari Firma / Kurum
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX}
                    placeholder="Örn: Vergi Dairesi / Banka / Mal Sahibi"
                    value={recCompanyName}
                    onChange={(e) => setRecCompanyName(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Otomatik İşlenecek Hesap
                  </label>
                  <select
                    value={recAccountId}
                    onChange={(e) => setRecAccountId(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm bg-white"
                  >
                    <option value="">Hesap Seçme</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.currency})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Tutar *
                  </label>
                  <input
                    type="number"
                    required
                    min={0}
                    step="any"
                    value={recAmount}
                    onChange={(e) => setRecAmount(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">Para</label>
                  <select
                    value={recCurrency}
                    onChange={(e) => setRecCurrency(e.target.value as CurrencyCode)}
                    className="w-full min-h-[42px] px-2.5 border border-[#DCE3EC] rounded-lg text-sm font-mono bg-white"
                  >
                    <option value="TRY">TRY</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">Sıklık</label>
                  <select
                    value={recFrequency}
                    onChange={(e) =>
                      setRecFrequency(e.target.value as AccountingRecurringFrequency)
                    }
                    className="w-full min-h-[42px] px-2.5 border border-[#DCE3EC] rounded-lg text-sm bg-white"
                  >
                    {(
                      Object.keys(
                        ACCOUNTING_RECURRING_FREQUENCY_LABELS
                      ) as AccountingRecurringFrequency[]
                    ).map((f) => (
                      <option key={f} value={f}>
                        {ACCOUNTING_RECURRING_FREQUENCY_LABELS[f]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    İlk / Sonraki Vade *
                  </label>
                  <input
                    type="date"
                    required
                    value={recNextDueDate}
                    onChange={(e) => setRecNextDueDate(e.target.value)}
                    className="w-full min-h-[42px] px-2 border border-[#DCE3EC] rounded-lg text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    KDV %
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={recVatRate}
                    onChange={(e) => setRecVatRate(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Kalan Taksit (0=Süresiz)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={recInstallments}
                    onChange={(e) => setRecInstallments(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">Yöntem</label>
                  <select
                    value={recMethod}
                    onChange={(e) =>
                      setRecMethod(e.target.value as AccountingPaymentMethod)
                    }
                    className="w-full min-h-[42px] px-2.5 border border-[#DCE3EC] rounded-lg text-sm bg-white"
                  >
                    {(
                      Object.keys(ACCOUNTING_PAYMENT_METHOD_LABELS) as AccountingPaymentMethod[]
                    ).map((m) => (
                      <option key={m} value={m}>
                        {ACCOUNTING_PAYMENT_METHOD_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#0B2239] cursor-pointer">
                <input
                  type="checkbox"
                  checked={recActive}
                  onChange={(e) => setRecActive(e.target.checked)}
                  className="w-4 h-4 accent-[#0066B3]"
                />
                <span>Plan aktif (Dashboard yaklaşan ödemeler listesinde göster)</span>
              </label>

              <div className="pt-3 border-t border-[#DCE3EC] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRecModalOpen(false)}
                  className="min-h-[42px] px-4 border border-[#DCE3EC] rounded-lg text-xs font-semibold cursor-pointer"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  disabled={recSubmitting}
                  className="min-h-[42px] px-5 bg-[#0066B3] hover:bg-[#00508E] text-white rounded-lg text-xs font-semibold cursor-pointer"
                >
                  {recSubmitting ? 'Kaydediliyor…' : 'Kaydet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bütçe / Hedef Modal */}
      {goalModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0B2239]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-[#DCE3EC] overflow-hidden">
            <div className="px-5 py-4 bg-[#0B2239] text-white border-b-2 border-[#007A53] flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                {editingGoal ? 'Bütçe / Hedefi Düzenle' : 'Yeni Bütçe Limiti / Rezerv Hedefi'}
              </h3>
              <button
                type="button"
                onClick={() => setGoalModalOpen(false)}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitGoal} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Hedef Tipi
                  </label>
                  <select
                    value={goalType}
                    onChange={(e) => setGoalType(e.target.value as AccountingGoalType)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm bg-white"
                  >
                    {(Object.keys(ACCOUNTING_GOAL_TYPE_LABELS) as AccountingGoalType[]).map(
                      (gt) => (
                        <option key={gt} value={gt}>
                          {ACCOUNTING_GOAL_TYPE_LABELS[gt]}
                        </option>
                      )
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Kategori
                  </label>
                  <select
                    value={goalCategory}
                    onChange={(e) =>
                      setGoalCategory(e.target.value as AccountingEntryCategory)
                    }
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm bg-white"
                  >
                    {(
                      Object.keys(ACCOUNTING_ENTRY_CATEGORY_LABELS) as AccountingEntryCategory[]
                    ).map((cat) => (
                      <option key={cat} value={cat}>
                        {ACCOUNTING_ENTRY_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                  Başlık *
                </label>
                <input
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX}
                  placeholder="Örn: Aylık Yakıt Limiti veya Q2 Geçici Vergi Rezervi"
                  value={goalTitle}
                  onChange={(e) => setGoalTitle(e.target.value)}
                  className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Hedef / Limit *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    step="any"
                    value={goalTarget}
                    onChange={(e) => setGoalTarget(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono tabular-nums"
                  />
                </div>
                {goalType === 'birikim_hedefi' && (
                  <div>
                    <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                      Biriken Tutar
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={goalCurrent}
                      onChange={(e) => setGoalCurrent(e.target.value)}
                      className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono tabular-nums"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Para Birimi
                  </label>
                  <select
                    value={goalCurrency}
                    onChange={(e) => setGoalCurrency(e.target.value as CurrencyCode)}
                    className="w-full min-h-[42px] px-2.5 border border-[#DCE3EC] rounded-lg text-sm font-mono bg-white"
                  >
                    <option value="TRY">TRY</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                  </select>
                </div>
              </div>

              <div className="pt-3 border-t border-[#DCE3EC] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setGoalModalOpen(false)}
                  className="min-h-[42px] px-4 border border-[#DCE3EC] rounded-lg text-xs font-semibold cursor-pointer"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  disabled={goalSubmitting}
                  className="min-h-[42px] px-5 bg-[#007A53] hover:bg-[#006344] text-white rounded-lg text-xs font-semibold cursor-pointer"
                >
                  {goalSubmitting ? 'Kaydediliyor…' : 'Kaydet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
