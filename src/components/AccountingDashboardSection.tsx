import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FileUp,
  Landmark,
  Plus,
  Target,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  ACCOUNTING_ENTRY_TYPE_LABELS,
  ACCOUNTING_GOAL_TYPE_LABELS,
  ACCOUNTING_RECURRING_FREQUENCY_LABELS,
  AccountingAccount,
  AccountingCheque,
  AccountingEntry,
  AccountingGoal,
  AccountingRecurring,
  AccountingTransfer,
  CurrencyCode,
} from '../types/tender';
import {
  computeAccountBalances,
  computeCashflowDashboardSummary,
  computeCurrencyLiquiditySummary,
  CURRENCIES,
  inferEntryCategory,
  isIncomeEntryType,
} from '../lib/accountingUtils';
import { ACCOUNTING_ENTRY_CATEGORY_LABELS } from '../types/tender';
import { formatCurrency, formatTurkishDate } from '../lib/trackingAndCalendar';
import { AccountingEntryPrefill } from './AccountingEntryModal';

interface AccountingDashboardSectionProps {
  accounts: AccountingAccount[];
  entries: AccountingEntry[];
  transfers: AccountingTransfer[];
  recurring: AccountingRecurring[];
  goals: AccountingGoal[];
  cheques: AccountingCheque[];
  canManageAccounting: boolean;
  onNewEntry: (prefill?: AccountingEntryPrefill | null) => void;
  onOpenTransferModal: () => void;
  onOpenNewAccount: () => void;
  onOpenPdfImport: () => void;
  onNavigateSubTab: (tab: 'accounts' | 'entries' | 'recurring_goals' | 'companies' | 'cheques' | 'reports') => void;
  onFilterByAccount: (accountId: string) => void;
  onViewEntry: (entry: AccountingEntry) => void;
  onProcessRecurring: (rec: AccountingRecurring) => Promise<void>;
}

export const AccountingDashboardSection: React.FC<AccountingDashboardSectionProps> = ({
  accounts,
  entries,
  transfers,
  recurring,
  goals,
  cheques,
  canManageAccounting,
  onNewEntry,
  onOpenTransferModal,
  onOpenNewAccount,
  onOpenPdfImport,
  onNavigateSubTab,
  onFilterByAccount,
  onViewEntry,
  onProcessRecurring,
}) => {
  const defaultCurrency = useMemo<CurrencyCode>(() => {
    const counts: Record<CurrencyCode, number> = { TRY: 0, USD: 0, EUR: 0 };
    for (const a of accounts) counts[a.currency] = (counts[a.currency] || 0) + 2;
    for (const e of entries) counts[e.currency] = (counts[e.currency] || 0) + 1;
    return (['TRY', 'USD', 'EUR'] as CurrencyCode[]).sort((a, b) => counts[b] - counts[a])[0];
  }, [accounts, entries]);

  const [selectedCurrency, setSelectedCurrency] = useState<CurrencyCode>(defaultCurrency);
  const [processingRecId, setProcessingRecId] = useState<string | null>(null);

  const computedBalances = useMemo(
    () => computeAccountBalances(accounts, entries, transfers),
    [accounts, entries, transfers]
  );

  const liquidityByCurrency = useMemo(
    () => computeCurrencyLiquiditySummary(computedBalances, entries, cheques),
    [computedBalances, entries, cheques]
  );

  const activeLiquidity = liquidityByCurrency[selectedCurrency];
  const dashboard = useMemo(
    () => computeCashflowDashboardSummary(entries, recurring, goals, selectedCurrency),
    [entries, recurring, goals, selectedCurrency]
  );

  const maxTrendBar = useMemo(() => {
    let max = 1;
    for (const pt of dashboard.monthlyTrend) {
      if (pt.income > max) max = pt.income;
      if (pt.expense > max) max = pt.expense;
    }
    return max;
  }, [dashboard.monthlyTrend]);

  const recentMovements = useMemo(
    () =>
      entries
        .filter((e) => e.currency === selectedCurrency && e.paymentStatus !== 'iptal')
        .slice(0, 8),
    [entries, selectedCurrency]
  );

  const handleQuickProcessRecurring = async (rec: AccountingRecurring) => {
    setProcessingRecId(rec.id);
    try {
      await onProcessRecurring(rec);
    } finally {
      setProcessingRecId(null);
    }
  };

  const currencyAccounts = computedBalances.filter((b) => b.account.currency === selectedCurrency);

  return (
    <div className="space-y-5">
      {/* Üst Komut & Para Birimi Çubuğu (esfamOS Business Header) */}
      <div className="bg-white border border-[#DCE3EC] rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#0066B3]">
            Nakit Akışı &amp; Finansal Komuta Merkezi
          </div>
          <h3 className="font-display text-base sm:text-lg font-bold text-[#0B2239]">
            İşletme Kasası, Gelir-Gider Dengesi ve Vade Öngörüsü
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-[#DCE3EC] rounded-lg overflow-hidden bg-[#F3F6FA]">
            {CURRENCIES.map((cur) => (
              <button
                key={cur}
                type="button"
                onClick={() => setSelectedCurrency(cur)}
                className={`min-h-[38px] px-3 text-xs font-mono font-bold cursor-pointer transition-colors ${
                  selectedCurrency === cur
                    ? 'bg-[#0B2239] text-white'
                    : 'text-[#4E5D6C] hover:text-[#0B2239]'
                }`}
              >
                {cur}
              </button>
            ))}
          </div>

          {canManageAccounting && (
            <>
              <button
                type="button"
                onClick={() =>
                  onNewEntry({
                    entryType: 'tahsilat',
                    category: 'satis_hakedis',
                    currency: selectedCurrency,
                  })
                }
                className="min-h-[38px] px-3 inline-flex items-center gap-1.5 bg-[#007A53] hover:bg-[#006344] text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Hızlı Gelir</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onNewEntry({
                    entryType: 'gider',
                    category: 'ofis_genel',
                    currency: selectedCurrency,
                  })
                }
                className="min-h-[38px] px-3 inline-flex items-center gap-1.5 bg-[#0B2239] hover:bg-[#143252] text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-[#FBBF24]" />
                <span>Hızlı Gider</span>
              </button>
              <button
                type="button"
                onClick={onOpenTransferModal}
                className="min-h-[38px] px-3 inline-flex items-center gap-1.5 border border-[#DCE3EC] bg-white hover:bg-[#F3F6FA] text-[#0B2239] text-xs font-semibold rounded-lg cursor-pointer transition-colors"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-[#0066B3]" />
                <span>Virman</span>
              </button>
              <button
                type="button"
                onClick={onOpenPdfImport}
                className="min-h-[38px] px-3 inline-flex items-center gap-1.5 border border-[#0066B3]/40 bg-[#0066B3]/5 hover:bg-[#0066B3]/10 text-[#0066B3] text-xs font-semibold rounded-lg cursor-pointer transition-colors"
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>PDF Fatura</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* 4 Ana Finansal Durum Kartı */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-[#DCE3EC] rounded-xl p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs text-[#4E5D6C]">
            <span className="font-semibold">Net Nakit &amp; Banka Likiditesi</span>
            <Wallet className="w-4 h-4 text-[#0066B3]" />
          </div>
          <div
            className={`text-2xl font-mono font-bold tabular-nums ${
              activeLiquidity.netLiquidPosition >= 0 ? 'text-[#0B2239]' : 'text-red-700'
            }`}
          >
            {formatCurrency(activeLiquidity.netLiquidPosition, selectedCurrency)}
          </div>
          <div className="text-[11px] text-[#4E5D6C] font-mono tabular-nums flex flex-wrap gap-x-2">
            <span>Kasa: {formatCurrency(activeLiquidity.cashBalance, selectedCurrency)}</span>
            <span>·</span>
            <span>Banka: {formatCurrency(activeLiquidity.bankBalance, selectedCurrency)}</span>
          </div>
        </div>

        <div className="bg-white border border-[#DCE3EC] rounded-xl p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs text-[#4E5D6C]">
            <span className="font-semibold">Bu Ay Gelir / Tahsilat</span>
            <TrendingUp className="w-4 h-4 text-[#007A53]" />
          </div>
          <div className="text-2xl font-mono font-bold text-[#007A53] tabular-nums">
            {formatCurrency(dashboard.monthIncome, selectedCurrency)}
          </div>
          <div className="text-[11px] text-[#4E5D6C] font-mono tabular-nums">
            Bekleyen Müşteri Alacağı: {formatCurrency(activeLiquidity.totalReceivables, selectedCurrency)}
          </div>
        </div>

        <div className="bg-white border border-[#DCE3EC] rounded-xl p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs text-[#4E5D6C]">
            <span className="font-semibold">Bu Ay Gider / Alım</span>
            <TrendingDown className="w-4 h-4 text-red-700" />
          </div>
          <div className="text-2xl font-mono font-bold text-red-700 tabular-nums">
            {formatCurrency(dashboard.monthExpense, selectedCurrency)}
          </div>
          <div className="text-[11px] text-[#4E5D6C] font-mono tabular-nums flex flex-wrap gap-x-2">
            <span>Açık Borç: {formatCurrency(activeLiquidity.totalPayables, selectedCurrency)}</span>
            {activeLiquidity.creditCardDebt > 0 && (
              <>
                <span>·</span>
                <span className="text-red-700">
                  Kart Borcu: {formatCurrency(activeLiquidity.creditCardDebt, selectedCurrency)}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="bg-white border border-[#DCE3EC] rounded-xl p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs text-[#4E5D6C]">
            <span className="font-semibold">Başabaş Dengesi &amp; Vade Riski</span>
            <Landmark className="w-4 h-4 text-[#0B2239]" />
          </div>
          <div className="flex items-baseline gap-2">
            <span
              className={`text-2xl font-mono font-bold tabular-nums ${
                dashboard.monthNet >= 0 ? 'text-[#007A53]' : 'text-red-700'
              }`}
            >
              %{dashboard.breakEvenRatioPct}
            </span>
            <span className="text-xs text-[#4E5D6C] font-mono tabular-nums">
              ({dashboard.monthNet >= 0 ? '+' : ''}
              {formatCurrency(dashboard.monthNet, selectedCurrency)})
            </span>
          </div>
          <div className="w-full h-1.5 bg-[#E5EAF1] rounded-full overflow-hidden">
            <div
              className={`h-full transition-all ${
                dashboard.breakEvenRatioPct >= 100 ? 'bg-[#007A53]' : 'bg-amber-600'
              }`}
              style={{ width: `${Math.min(100, Math.max(0, dashboard.breakEvenRatioPct))}%` }}
            />
          </div>
          <div className="text-[11px] text-[#4E5D6C] font-mono tabular-nums">
            {dashboard.overdueInvoicesCount > 0 ? (
              <span className="text-red-700 font-semibold">
                {dashboard.overdueInvoicesCount} vadesi geçmiş ({formatCurrency(dashboard.overdueInvoicesAmount, selectedCurrency)})
              </span>
            ) : (
              <span>Vadesi geçmiş açık fatura yok</span>
            )}
          </div>
        </div>
      </div>

      {/* Kasa / Banka / Kart Özeti Şeridi */}
      <div className="bg-white border border-[#DCE3EC] rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h4 className="font-display text-sm font-bold text-[#0B2239]">
              Kasa, Banka ve Kart Bakiyeleri ({selectedCurrency})
            </h4>
            <p className="text-xs text-[#4E5D6C]">
              Hesap kartına tıklayarak o hesaba ait hareket ekstresini görüntüleyebilirsiniz.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {canManageAccounting && (
              <button
                type="button"
                onClick={onOpenNewAccount}
                className="min-h-[36px] px-3 inline-flex items-center gap-1.5 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-xs font-semibold text-[#0B2239] rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#0066B3]" />
                <span>Hesap Ekle</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateSubTab('accounts')}
              className="min-h-[36px] px-3 inline-flex items-center gap-1 text-xs font-semibold text-[#0066B3] hover:underline cursor-pointer"
            >
              <span>Tüm Hesaplar</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {currencyAccounts.length === 0 ? (
          <div className="p-4 bg-[#F3F6FA] border border-dashed border-[#DCE3EC] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-[#4E5D6C]">
              {selectedCurrency} para biriminde henüz kasa, banka veya şirket kredi kartı tanımlanmamış.
            </p>
            {canManageAccounting && (
              <button
                type="button"
                onClick={onOpenNewAccount}
                className="min-h-[36px] px-3 bg-[#0066B3] hover:bg-[#00508E] text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
              >
                İlk Kasa / Banka Hesabını Ekle
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {currencyAccounts.map((bal) => (
              <button
                key={bal.account.id}
                type="button"
                onClick={() => onFilterByAccount(bal.account.id)}
                className="text-left p-3.5 bg-[#F3F6FA]/70 hover:bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg transition-colors cursor-pointer space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#0B2239] truncate">{bal.account.name}</span>
                  {bal.account.accountType === 'kredi_karti' ? (
                    <CreditCard className="w-3.5 h-3.5 text-[#0066B3] shrink-0" />
                  ) : bal.account.accountType === 'banka' ? (
                    <Landmark className="w-3.5 h-3.5 text-[#0066B3] shrink-0" />
                  ) : (
                    <Wallet className="w-3.5 h-3.5 text-[#007A53] shrink-0" />
                  )}
                </div>
                <div
                  className={`text-lg font-mono font-bold tabular-nums ${
                    bal.liveBalance >= 0 ? 'text-[#0B2239]' : 'text-red-700'
                  }`}
                >
                  {formatCurrency(bal.liveBalance, bal.account.currency)}
                </div>
                {bal.account.accountType === 'kredi_karti' && bal.account.creditLimit > 0 ? (
                  <div className="space-y-1">
                    <div className="w-full h-1.5 bg-[#DCE3EC] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0066B3]"
                        style={{ width: `${bal.creditUtilizationPct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-[#4E5D6C] font-mono tabular-nums">
                      Kalan Limit: {formatCurrency(bal.creditAvailable, bal.account.currency)}
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-[#4E5D6C] truncate">
                    {bal.account.bankName || 'Nakit / Kurumsal Hesap'} · {bal.movementCount} işlem
                  </div>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 6 Aylık Nakit Akışı & Kategori Gider Dağılımı */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white border border-[#DCE3EC] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-display text-sm font-bold text-[#0B2239]">
                6 Aylık Gelir / Gider Nakit Akışı ({selectedCurrency})
              </h4>
              <p className="text-xs text-[#4E5D6C]">
                Aylık tahsilat/satış faturaları ile alım/gider karşılaştırması
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-[#4E5D6C]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-[#007A53] inline-block rounded-xs" />
                Gelir
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-[#0B2239] inline-block rounded-xs" />
                Gider
              </span>
            </div>
          </div>

          <div className="grid grid-cols-6 gap-2 sm:gap-4 items-end h-44 pt-4 border-b border-[#DCE3EC] pb-2">
            {dashboard.monthlyTrend.map((pt) => {
              const incH = Math.round((pt.income / maxTrendBar) * 100);
              const expH = Math.round((pt.expense / maxTrendBar) * 100);
              return (
                <div key={pt.monthKey} className="flex flex-col items-center h-full justify-end gap-2">
                  <div className="w-full flex-1 flex items-end justify-center gap-1 sm:gap-1.5">
                    <div
                      title={`${pt.label} Gelir: ${formatCurrency(pt.income, selectedCurrency)}`}
                      className="w-3 sm:w-5 bg-[#007A53] rounded-t-xs transition-all"
                      style={{ height: `${pt.income > 0 ? Math.max(6, incH) : 2}%` }}
                    />
                    <div
                      title={`${pt.label} Gider: ${formatCurrency(pt.expense, selectedCurrency)}`}
                      className="w-3 sm:w-5 bg-[#0B2239] rounded-t-xs transition-all"
                      style={{ height: `${pt.expense > 0 ? Math.max(6, expH) : 2}%` }}
                    />
                  </div>
                  <div className="text-center">
                    <div className="text-[11px] font-bold text-[#0B2239]">{pt.label}</div>
                    <div
                      className={`text-[10px] font-mono tabular-nums ${
                        pt.net >= 0 ? 'text-[#007A53]' : 'text-red-700'
                      }`}
                    >
                      {pt.net === 0 ? '0' : `${pt.net > 0 ? '+' : ''}${Math.round(pt.net / 1000)}k`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="bg-white border border-[#DCE3EC] rounded-xl p-5 space-y-4">
          <div>
            <h4 className="font-display text-sm font-bold text-[#0B2239]">
              Bu Ay Kategori Dağılımı
            </h4>
            <p className="text-xs text-[#4E5D6C]">
              Gider ve alımların harcama kalemlerine dağılımı
            </p>
          </div>

          {dashboard.topExpenseCategories.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#4E5D6C]">
              Bu ay için {selectedCurrency} gider kaydı bulunmuyor.
            </div>
          ) : (
            <div className="space-y-3">
              {dashboard.topExpenseCategories.slice(0, 6).map((cat) => (
                <div key={cat.category} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#0B2239] truncate">{cat.label}</span>
                    <span className="font-mono font-semibold text-[#0B2239] tabular-nums">
                      {formatCurrency(cat.amount, selectedCurrency)} ({cat.percentage}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-[#E5EAF1] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0066B3]"
                      style={{ width: `${Math.min(100, cat.percentage)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Yaklaşan Düzenli Ödemeler & Bütçe / Hedef Durumu */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-[#DCE3EC] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#0066B3]" />
              <h4 className="font-display text-sm font-bold text-[#0B2239]">
                Yaklaşan Düzenli Ödemeler &amp; Taksitler
              </h4>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSubTab('recurring_goals')}
              className="text-xs font-semibold text-[#0066B3] hover:underline cursor-pointer"
            >
              Planları Yönet
            </button>
          </div>

          {dashboard.upcomingRecurring.length === 0 ? (
            <div className="p-4 bg-[#F3F6FA] rounded-lg text-xs text-[#4E5D6C]">
              Önümüzdeki 30 gün içinde beklenen düzenli ödeme veya taksit bulunmuyor.
            </div>
          ) : (
            <div className="divide-y divide-[#DCE3EC]">
              {dashboard.upcomingRecurring.slice(0, 5).map((rec) => (
                <div
                  key={rec.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#0B2239] truncate">
                      {rec.title}
                    </div>
                    <div className="text-[11px] text-[#4E5D6C] font-mono tabular-nums">
                      {formatTurkishDate(rec.nextDueDate)} ·{' '}
                      <span
                        className={
                          rec.daysLeft < 0
                            ? 'text-red-700 font-bold'
                            : rec.daysLeft <= 5
                            ? 'text-amber-700 font-bold'
                            : ''
                        }
                      >
                        {rec.daysLeft < 0
                          ? `${Math.abs(rec.daysLeft)} gün gecikti`
                          : rec.daysLeft === 0
                          ? 'Bugün vade'
                          : `${rec.daysLeft} gün kaldı`}
                      </span>{' '}
                      · {ACCOUNTING_RECURRING_FREQUENCY_LABELS[rec.frequency]}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-xs font-mono font-bold tabular-nums ${
                        rec.direction === 'gelir' ? 'text-[#007A53]' : 'text-[#0B2239]'
                      }`}
                    >
                      {rec.direction === 'gelir' ? '+' : '-'}
                      {formatCurrency(rec.amount, rec.currency)}
                    </span>
                    {canManageAccounting && (
                      <button
                        type="button"
                        disabled={processingRecId === rec.id}
                        onClick={() => handleQuickProcessRecurring(rec)}
                        className="min-h-[32px] px-2.5 inline-flex items-center gap-1 bg-[#007A53] hover:bg-[#006344] text-white text-[11px] font-semibold rounded-md cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{processingRecId === rec.id ? '…' : 'İşle'}</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#DCE3EC] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Target className="w-4 h-4 text-[#007A53]" />
              <h4 className="font-display text-sm font-bold text-[#0B2239]">
                Bütçe Limitleri &amp; Rezerv Kasaları
              </h4>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSubTab('recurring_goals')}
              className="text-xs font-semibold text-[#0066B3] hover:underline cursor-pointer"
            >
              Hedefleri Düzenle
            </button>
          </div>

          {dashboard.goalProgress.length === 0 ? (
            <div className="p-4 bg-[#F3F6FA] rounded-lg text-xs text-[#4E5D6C]">
              Henüz {selectedCurrency} bütçe limiti veya vergi/rezerv hedefi oluşturulmamış.
            </div>
          ) : (
            <div className="space-y-3">
              {dashboard.goalProgress.slice(0, 5).map((item) => (
                <div key={item.goal.id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <div className="min-w-0">
                      <span className="font-bold text-[#0B2239] truncate">{item.goal.title}</span>
                      <span className="text-[11px] text-[#4E5D6C] ml-1.5">
                        · {ACCOUNTING_GOAL_TYPE_LABELS[item.goal.goalType]}
                      </span>
                    </div>
                    <span
                      className={`font-mono font-semibold tabular-nums shrink-0 ${
                        item.isExceeded ? 'text-red-700' : 'text-[#0B2239]'
                      }`}
                    >
                      {formatCurrency(item.spentOrSaved, selectedCurrency)} /{' '}
                      {formatCurrency(item.goal.targetAmount, selectedCurrency)}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-[#E5EAF1] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        item.isExceeded
                          ? 'bg-red-600'
                          : item.goal.goalType === 'birikim_hedefi'
                          ? 'bg-[#007A53]'
                          : 'bg-[#0066B3]'
                      }`}
                      style={{ width: `${Math.min(100, item.percentage)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Son Finansal Hareketler */}
      <div className="bg-white border border-[#DCE3EC] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 bg-[#F3F6FA] border-b border-[#DCE3EC] flex items-center justify-between">
          <h4 className="font-display text-sm font-bold text-[#0B2239]">
            Son Muhasebe Hareketleri ({selectedCurrency})
          </h4>
          <button
            type="button"
            onClick={() => onNavigateSubTab('entries')}
            className="text-xs font-semibold text-[#0066B3] hover:underline cursor-pointer"
          >
            Tüm İşlemleri Gör
          </button>
        </div>

        {recentMovements.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#4E5D6C]">
            {selectedCurrency} para biriminde henüz işlem kaydı bulunmuyor.
          </div>
        ) : (
          <div className="divide-y divide-[#DCE3EC]">
            {recentMovements.map((entry) => {
              const income = isIncomeEntryType(entry.entryType);
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onViewEntry(entry)}
                  className="w-full text-left px-5 py-3 flex items-center justify-between gap-4 hover:bg-[#F3F6FA]/60 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#0B2239] truncate">
                      {entry.title}
                    </div>
                    <div className="text-[11px] text-[#4E5D6C] flex flex-wrap items-center gap-x-2">
                      <span className="font-mono tabular-nums">
                        {formatTurkishDate(entry.entryDate)}
                      </span>
                      <span>·</span>
                      <span>{entry.companyName}</span>
                      <span>·</span>
                      <span>{ACCOUNTING_ENTRY_TYPE_LABELS[entry.entryType]}</span>
                      <span>·</span>
                      <span>{ACCOUNTING_ENTRY_CATEGORY_LABELS[inferEntryCategory(entry)]}</span>
                      {entry.accountName && (
                        <>
                          <span>·</span>
                          <span className="text-[#0066B3] font-medium">{entry.accountName}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div
                    className={`text-sm font-mono font-bold tabular-nums shrink-0 ${
                      income ? 'text-[#007A53]' : 'text-[#0B2239]'
                    }`}
                  >
                    {income ? '+' : '-'}
                    {formatCurrency(entry.totalAmount, entry.currency)}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
