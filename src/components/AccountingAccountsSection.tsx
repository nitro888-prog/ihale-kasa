import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Calculator,
  CreditCard,
  Edit3,
  Landmark,
  LayoutGrid,
  List,
  Plus,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  ACCOUNTING_ACCOUNT_TYPE_LABELS,
  AccountingAccount,
  AccountingAccountType,
  AccountingEntry,
  AccountingTransfer,
  CurrencyCode,
  isOwnRecord,
  SCHEMA_LIMITS,
} from '../types/tender';
import {
  AccountingAccountInput,
  AccountingTransferInput,
} from '../services/firestoreService';
import {
  computeAccountBalances,
  ComputedAccountBalance,
} from '../lib/accountingUtils';
import {
  formatCurrency,
  formatTurkishDate,
  getTodayDateStr,
} from '../lib/trackingAndCalendar';

interface AccountingAccountsSectionProps {
  currentUid: string;
  isAdmin?: boolean;
  accounts: AccountingAccount[];
  entries: AccountingEntry[];
  transfers: AccountingTransfer[];
  canManageAccounting: boolean;
  externalOpenAccountModalSignal?: number;
  externalOpenTransferModalSignal?: number;
  onSaveAccount: (data: AccountingAccountInput, editingId?: string) => Promise<void>;
  onReconcileAccount: (
    account: AccountingAccount,
    countedBalance: number,
    expectedBalance: number,
    reconcileDate: string,
    notes: string
  ) => Promise<void>;
  onDeleteAccount: (account: AccountingAccount) => Promise<void>;
  onCreateTransfer: (data: AccountingTransferInput) => Promise<void>;
  onDeleteTransfer: (transfer: AccountingTransfer) => Promise<void>;
  onViewAccountEntries: (accountId: string) => void;
}

type AccountViewMode = 'cards' | 'list';
const ACCOUNTS_VIEW_MODE_KEY = 'tiniatech_accounting_accounts_view_mode';

function loadInitialAccountViewMode(): AccountViewMode {
  try {
    const saved = localStorage.getItem(ACCOUNTS_VIEW_MODE_KEY);
    return saved === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
}

export const AccountingAccountsSection: React.FC<AccountingAccountsSectionProps> = ({
  currentUid,
  isAdmin = false,
  accounts,
  entries,
  transfers,
  canManageAccounting,
  externalOpenAccountModalSignal = 0,
  externalOpenTransferModalSignal = 0,
  onSaveAccount,
  onReconcileAccount,
  onDeleteAccount,
  onCreateTransfer,
  onDeleteTransfer,
  onViewAccountEntries,
}) => {
  const todayStr = getTodayDateStr();
  const [viewMode, setViewMode] = useState<AccountViewMode>(() => loadInitialAccountViewMode());
  const handleChangeViewMode = (mode: AccountViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(ACCOUNTS_VIEW_MODE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  };

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<AccountingAccount | null>(null);
  const [name, setName] = useState('');
  const [accountType, setAccountType] = useState<AccountingAccountType>('kasa');
  const [currency, setCurrency] = useState<CurrencyCode>('TRY');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [creditLimit, setCreditLimit] = useState('0');
  const [bankName, setBankName] = useState('');
  const [iban, setIban] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [accNotes, setAccNotes] = useState('');
  const [accSubmitting, setAccSubmitting] = useState(false);
  const [accError, setAccError] = useState<string | null>(null);

  // Virman Modal
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferFee, setTransferFee] = useState('0');
  const [transferDate, setTransferDate] = useState(todayStr);
  const [transferDesc, setTransferDesc] = useState('');
  const [transferSubmitting, setTransferSubmitting] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  // Gün Sonu Kasa Sayımı Modal
  const [reconcileTarget, setReconcileTarget] = useState<ComputedAccountBalance | null>(null);
  const [countedValue, setCountedValue] = useState('');
  const [reconcileDate, setReconcileDate] = useState(todayStr);
  const [reconcileNote, setReconcileNote] = useState('');
  const [reconcileSubmitting, setReconcileSubmitting] = useState(false);

  const computedBalances = useMemo(
    () => computeAccountBalances(accounts, entries, transfers),
    [accounts, entries, transfers]
  );

  React.useEffect(() => {
    if (externalOpenAccountModalSignal > 0) {
      openNewAccountModal();
    }
  }, [externalOpenAccountModalSignal]);

  React.useEffect(() => {
    if (externalOpenTransferModalSignal > 0) {
      openNewTransferModal();
    }
  }, [externalOpenTransferModalSignal]);

  const openNewAccountModal = () => {
    setEditingAccount(null);
    setName('');
    setAccountType('kasa');
    setCurrency('TRY');
    setOpeningBalance('0');
    setCreditLimit('0');
    setBankName('');
    setIban('');
    setIsDefault(accounts.length === 0);
    setAccNotes('');
    setAccError(null);
    setAccountModalOpen(true);
  };

  const openEditAccountModal = (acc: AccountingAccount) => {
    setEditingAccount(acc);
    setName(acc.name);
    setAccountType(acc.accountType);
    setCurrency(acc.currency);
    setOpeningBalance(String(acc.openingBalance ?? 0));
    setCreditLimit(String(acc.creditLimit ?? 0));
    setBankName(acc.bankName || '');
    setIban(acc.iban || '');
    setIsDefault(Boolean(acc.isDefault));
    setAccNotes(acc.notes || '');
    setAccError(null);
    setAccountModalOpen(true);
  };

  const openNewTransferModal = () => {
    const first = accounts[0];
    const second = accounts.find((a) => a.id !== first?.id && a.currency === first?.currency) || accounts[1];
    setFromAccountId(first?.id || '');
    setToAccountId(second?.id || '');
    setTransferAmount('');
    setTransferFee('0');
    setTransferDate(todayStr);
    setTransferDesc('');
    setTransferError(null);
    setTransferModalOpen(true);
  };

  const openReconcileModal = (bal: ComputedAccountBalance) => {
    setReconcileTarget(bal);
    setCountedValue(String(bal.liveBalance));
    setReconcileDate(todayStr);
    setReconcileNote(bal.account.notes || '');
  };

  const handleSubmitAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setAccError('Hesap adı zorunludur.');
      return;
    }
    const openBal = Number(openingBalance) || 0;
    setAccSubmitting(true);
    setAccError(null);
    try {
      await onSaveAccount(
        {
          name: name.trim(),
          accountType,
          currency,
          openingBalance: openBal,
          creditLimit: accountType === 'kredi_karti' ? Math.max(0, Number(creditLimit) || 0) : 0,
          bankName: bankName.trim(),
          iban: iban.trim(),
          isDefault,
          lastCountedBalance: editingAccount ? editingAccount.lastCountedBalance : openBal,
          lastCountedAt: editingAccount ? editingAccount.lastCountedAt : '',
          lastCountDiff: editingAccount ? editingAccount.lastCountDiff : 0,
          notes: accNotes.trim(),
        },
        editingAccount?.id
      );
      setAccountModalOpen(false);
    } catch (err) {
      setAccError(err instanceof Error ? err.message : 'Hesap kaydedilemedi.');
    } finally {
      setAccSubmitting(false);
    }
  };

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    const fromAcc = accounts.find((a) => a.id === fromAccountId);
    const toAcc = accounts.find((a) => a.id === toAccountId);
    if (!fromAcc || !toAcc) {
      setTransferError('Lütfen kaynak ve hedef hesapları seçin.');
      return;
    }
    if (fromAcc.id === toAcc.id) {
      setTransferError('Kaynak ve hedef hesap aynı olamaz.');
      return;
    }
    if (fromAcc.currency !== toAcc.currency) {
      setTransferError('Virman aynı para birimindeki hesaplar arasında yapılmalıdır.');
      return;
    }
    const amt = Math.max(0, Number(transferAmount) || 0);
    if (amt <= 0) {
      setTransferError('Transfer tutarı 0’dan büyük olmalıdır.');
      return;
    }
    setTransferSubmitting(true);
    setTransferError(null);
    try {
      await onCreateTransfer({
        fromAccountId: fromAcc.id,
        fromAccountName: fromAcc.name,
        toAccountId: toAcc.id,
        toAccountName: toAcc.name,
        amount: amt,
        feeAmount: Math.max(0, Number(transferFee) || 0),
        currency: fromAcc.currency,
        transferDate,
        description: transferDesc.trim(),
      });
      setTransferModalOpen(false);
    } catch (err) {
      setTransferError(err instanceof Error ? err.message : 'Virman kaydedilemedi.');
    } finally {
      setTransferSubmitting(false);
    }
  };

  const handleSubmitReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reconcileTarget) return;
    setReconcileSubmitting(true);
    try {
      await onReconcileAccount(
        reconcileTarget.account,
        Number(countedValue) || 0,
        reconcileTarget.liveBalance,
        reconcileDate,
        reconcileNote
      );
      setReconcileTarget(null);
    } finally {
      setReconcileSubmitting(false);
    }
  };

  const fromAccSelected = accounts.find((a) => a.id === fromAccountId);
  const matchingToAccounts = accounts.filter(
    (a) => a.id !== fromAccountId && (!fromAccSelected || a.currency === fromAccSelected.currency)
  );

  return (
    <div className="space-y-6">
      {/* Araç Çubuğu */}
      <div className="bg-white border border-[#DCE3EC] rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-bold text-[#0B2239]">
            Kasa, Banka Hesapları, Şirket Kartları ve POS
          </h3>
          <p className="text-xs text-[#4E5D6C] mt-0.5">
            Tüm hesap bakiyeleri açılış tutarı, tahsilatlar, ödemeler ve virmanlardan anlık hesaplanır.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className="flex items-center gap-1 p-1 bg-[#F3F6FA] rounded-lg shrink-0"
            role="group"
            aria-label="Kasa ve Banka Görünüm Seçeneği"
          >
            <button
              type="button"
              onClick={() => handleChangeViewMode('cards')}
              aria-pressed={viewMode === 'cards'}
              className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'cards'
                  ? 'bg-white text-[#0B2239] shadow-xs'
                  : 'text-[#4E5D6C] hover:text-[#0B2239]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Kartlar</span>
            </button>
            <button
              type="button"
              onClick={() => handleChangeViewMode('list')}
              aria-pressed={viewMode === 'list'}
              className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'list'
                  ? 'bg-white text-[#0B2239] shadow-xs'
                  : 'text-[#4E5D6C] hover:text-[#0B2239]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Liste</span>
            </button>
          </div>

          {canManageAccounting && (
            <>
              {accounts.length >= 2 && (
                <button
                  type="button"
                  onClick={openNewTransferModal}
                  className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 border border-[#0066B3]/40 bg-[#0066B3]/5 hover:bg-[#0066B3]/10 text-[#0066B3] text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <ArrowLeftRight className="w-4 h-4" />
                  <span>Hesaplar Arası Virman</span>
                </button>
              )}
              <button
                type="button"
                onClick={openNewAccountModal}
                className="min-h-[40px] px-4 inline-flex items-center gap-1.5 bg-[#0066B3] hover:bg-[#00508E] text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Yeni Kasa / Banka / Kart Ekle</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Hesap Kartları */}
      {computedBalances.length === 0 ? (
        <div className="bg-white border border-[#DCE3EC] rounded-xl p-10 text-center space-y-3">
          <Wallet className="w-8 h-8 text-[#868686] mx-auto" />
          <p className="text-sm font-medium text-[#0B2239]">
            Henüz tanımlanmış nakit kasa, banka hesabı veya şirket kredi kartı bulunmuyor.
          </p>
          {canManageAccounting && (
            <button
              type="button"
              onClick={openNewAccountModal}
              className="min-h-[40px] px-4 bg-[#0066B3] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              İlk Hesabı Oluştur
            </button>
          )}
        </div>
      ) : viewMode === 'list' ? (
        <div className="bg-white border border-[#DCE3EC] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0B2239] text-slate-200 border-b border-[#DCE3EC] font-semibold">
                  <th className="py-3 px-4">Hesap Adı &amp; Türü</th>
                  <th className="py-3 px-4">Banka / IBAN</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Açılış</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Girişler</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Çıkışlar</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Güncel Bakiye</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">İşlemler</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EC]">
                {computedBalances.map((bal) => {
                  const { account } = bal;
                  const canDeleteOwn =
                    Boolean(isAdmin) ||
                    (canManageAccounting && (currentUid ? isOwnRecord(account, currentUid) : true));
                  return (
                    <tr key={account.id} className="hover:bg-[#F3F6FA]/60">
                      <td className="py-3.5 px-4 align-top">
                        <div className="font-bold text-[#0B2239]">{account.name}</div>
                        <div className="text-[11px] font-semibold text-[#0066B3] mt-0.5">
                          {ACCOUNTING_ACCOUNT_TYPE_LABELS[account.accountType]}
                          {account.isDefault ? ' · Varsayılan' : ''}
                          {' · '}
                          {account.currency}
                        </div>
                        {account.accountType === 'kredi_karti' && account.creditLimit > 0 && (
                          <div className="text-[11px] text-[#4E5D6C] font-mono tabular-nums mt-0.5">
                            Limit Kullanımı: %{bal.creditUtilizationPct} (
                            {formatCurrency(account.creditLimit, account.currency)})
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top text-[#4E5D6C] font-mono text-[11px]">
                        {account.bankName || account.iban ? (
                          <>
                            {account.bankName && <div>{account.bankName}</div>}
                            {account.iban && <div>{account.iban}</div>}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums text-[#4E5D6C] whitespace-nowrap">
                        {formatCurrency(account.openingBalance, account.currency)}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums text-[#007A53] font-semibold whitespace-nowrap">
                        +{formatCurrency(bal.inflows + bal.transfersIn, account.currency)}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums text-red-700 font-semibold whitespace-nowrap">
                        -{formatCurrency(bal.outflows + bal.transfersOut + bal.transferFees, account.currency)}
                      </td>
                      <td
                        className={`py-3.5 px-4 align-top text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          bal.liveBalance >= 0 ? 'text-[#0B2239]' : 'text-red-700'
                        }`}
                      >
                        {formatCurrency(bal.liveBalance, account.currency)}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onViewAccountEntries(account.id)}
                            className="min-h-[34px] px-2.5 text-xs font-semibold text-[#0066B3] border border-[#DCE3EC] bg-white hover:bg-[#F3F6FA] rounded-md cursor-pointer"
                          >
                            Ekstre ({bal.movementCount})
                          </button>
                          {canManageAccounting && (
                            <>
                              <button
                                type="button"
                                onClick={() => openReconcileModal(bal)}
                                title="Gün Sonu Kasa Sayımı / Mutabakat"
                                className="min-h-[34px] px-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#007A53] border border-[#DCE3EC] bg-white hover:bg-[#007A53]/10 rounded-md cursor-pointer"
                              >
                                <Calculator className="w-3.5 h-3.5" />
                                <span>Sayım</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditAccountModal(account)}
                                aria-label="Hesabı Düzenle"
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center text-[#4E5D6C] hover:text-[#0B2239] border border-[#DCE3EC] hover:bg-[#F3F6FA] rounded-md cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {canDeleteOwn && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteAccount(account)}
                                  aria-label="Hesabı Sil"
                                  className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center text-red-700 border border-[#DCE3EC] hover:bg-red-50 rounded-md cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {computedBalances.map((bal) => {
            const { account } = bal;
            const canDeleteOwn =
              Boolean(isAdmin) ||
              (canManageAccounting && (currentUid ? isOwnRecord(account, currentUid) : true));
            return (
              <div
                key={account.id}
                className="bg-white border border-[#DCE3EC] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#0066B3]">
                        {ACCOUNTING_ACCOUNT_TYPE_LABELS[account.accountType]}
                        {account.isDefault ? ' · Varsayılan' : ''}
                      </div>
                      <h4 className="font-display text-sm font-bold text-[#0B2239] truncate mt-0.5">
                        {account.name}
                      </h4>
                      {(account.bankName || account.iban) && (
                        <p className="text-[11px] text-[#4E5D6C] font-mono truncate mt-0.5">
                          {account.bankName} {account.iban ? `· ${account.iban}` : ''}
                        </p>
                      )}
                    </div>
                    {account.accountType === 'kredi_karti' ? (
                      <CreditCard className="w-5 h-5 text-[#0066B3] shrink-0" />
                    ) : account.accountType === 'banka' ? (
                      <Landmark className="w-5 h-5 text-[#0066B3] shrink-0" />
                    ) : (
                      <Wallet className="w-5 h-5 text-[#007A53] shrink-0" />
                    )}
                  </div>

                  <div>
                    <div className="text-[11px] text-[#4E5D6C]">Güncel Hesap Bakiyesi</div>
                    <div
                      className={`text-2xl font-mono font-bold tabular-nums mt-0.5 ${
                        bal.liveBalance >= 0 ? 'text-[#0B2239]' : 'text-red-700'
                      }`}
                    >
                      {formatCurrency(bal.liveBalance, account.currency)}
                    </div>
                  </div>

                  {account.accountType === 'kredi_karti' && account.creditLimit > 0 && (
                    <div className="p-2.5 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#4E5D6C]">Kart Limiti Kullanımı</span>
                        <span className="font-mono font-semibold text-[#0B2239] tabular-nums">
                          {bal.creditUtilizationPct}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-[#DCE3EC] rounded-full overflow-hidden">
                        <div
                          className={`h-full ${
                            bal.creditUtilizationPct >= 85 ? 'bg-red-600' : 'bg-[#0066B3]'
                          }`}
                          style={{ width: `${bal.creditUtilizationPct}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#4E5D6C]">
                        <span>Borç: {formatCurrency(bal.creditUsed, account.currency)}</span>
                        <span>Limit: {formatCurrency(account.creditLimit, account.currency)}</span>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#DCE3EC] text-[11px]">
                    <div>
                      <span className="text-[#4E5D6C] block">Açılış</span>
                      <span className="font-mono font-semibold text-[#0B2239] tabular-nums">
                        {formatCurrency(account.openingBalance, account.currency)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#4E5D6C] block">Girişler</span>
                      <span className="font-mono font-semibold text-[#007A53] tabular-nums">
                        +{formatCurrency(bal.inflows + bal.transfersIn, account.currency)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#4E5D6C] block">Çıkışlar</span>
                      <span className="font-mono font-semibold text-red-700 tabular-nums">
                        -{formatCurrency(bal.outflows + bal.transfersOut + bal.transferFees, account.currency)}
                      </span>
                    </div>
                  </div>

                  {account.lastCountedAt && (
                    <div className="text-[11px] text-[#4E5D6C] font-mono tabular-nums">
                      Son Sayım ({formatTurkishDate(account.lastCountedAt)}):{' '}
                      {formatCurrency(account.lastCountedBalance, account.currency)}
                      {account.lastCountDiff !== 0 && (
                        <span className="text-amber-700 font-semibold ml-1">
                          (Fark: {account.lastCountDiff > 0 ? '+' : ''}
                          {formatCurrency(account.lastCountDiff, account.currency)})
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#DCE3EC]">
                  <button
                    type="button"
                    onClick={() => onViewAccountEntries(account.id)}
                    className="min-h-[34px] px-2.5 text-xs font-semibold text-[#0066B3] hover:bg-[#0066B3]/10 rounded-md cursor-pointer"
                  >
                    Ekstreyi Gör ({bal.movementCount})
                  </button>

                  {canManageAccounting && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openReconcileModal(bal)}
                        title="Gün Sonu Kasa Sayımı / Mutabakat"
                        className="min-h-[34px] px-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#007A53] hover:bg-[#007A53]/10 rounded-md cursor-pointer"
                      >
                        <Calculator className="w-3.5 h-3.5" />
                        <span>Sayım</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditAccountModal(account)}
                        aria-label="Hesabı Düzenle"
                        className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center text-[#4E5D6C] hover:text-[#0B2239] hover:bg-[#F3F6FA] rounded-md cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      {canDeleteOwn && (
                        <button
                          type="button"
                          onClick={() => onDeleteAccount(account)}
                          aria-label="Hesabı Sil"
                          className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Hesaplar Arası Virman Geçmişi */}
      <div className="bg-white border border-[#DCE3EC] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 bg-[#F3F6FA] border-b border-[#DCE3EC] flex items-center justify-between">
          <h4 className="font-display text-sm font-bold text-[#0B2239]">
            Hesaplar Arası Virman ve Kart Borcu Ödeme Geçmişi ({transfers.length})
          </h4>
        </div>

        {transfers.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#4E5D6C]">
            Henüz kasa-banka virmanı veya kart borcu ödeme transferi kaydedilmemiş.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#DCE3EC] text-[#4E5D6C]">
                  <th className="py-2.5 px-4 font-semibold">Tarih</th>
                  <th className="py-2.5 px-4 font-semibold">Kaynak → Hedef Hesap</th>
                  <th className="py-2.5 px-4 font-semibold">Açıklama</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Tutar &amp; Masraf</th>
                  {canManageAccounting && <th className="py-2.5 px-4 text-right">İşlem</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EC]">
                {transfers.map((tr) => {
                  const canDeleteOwn =
                    Boolean(isAdmin) ||
                    (canManageAccounting && (currentUid ? isOwnRecord(tr, currentUid) : true));
                  return (
                    <tr key={tr.id} className="hover:bg-[#F3F6FA]/50">
                      <td className="py-3 px-4 font-mono tabular-nums text-[#4E5D6C]">
                        {formatTurkishDate(tr.transferDate)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-[#0B2239]">
                        {tr.fromAccountName} → {tr.toAccountName}
                      </td>
                      <td className="py-3 px-4 text-[#4E5D6C]">{tr.description || '—'}</td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-[#0B2239] tabular-nums">
                        {formatCurrency(tr.amount, tr.currency)}
                        {tr.feeAmount > 0 && (
                          <span className="block text-[10px] font-normal text-[#4E5D6C]">
                            Masraf: {formatCurrency(tr.feeAmount, tr.currency)}
                          </span>
                        )}
                      </td>
                      {canManageAccounting && (
                        <td className="py-3 px-4 text-right">
                          {canDeleteOwn && (
                            <button
                              type="button"
                              onClick={() => onDeleteTransfer(tr)}
                              className="p-1.5 text-red-700 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Hesap Ekle / Düzenle Modal */}
      {accountModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0B2239]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-[#DCE3EC] overflow-hidden">
            <div className="px-5 py-4 bg-[#0B2239] text-white border-b-2 border-[#007A53] flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                {editingAccount ? 'Hesap Kartını Düzenle' : 'Yeni Kasa / Banka / Kart'}
              </h3>
              <button
                type="button"
                onClick={() => setAccountModalOpen(false)}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitAccount} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              {accError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                  {accError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                  Hesap Adı *
                </label>
                <input
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.ACCOUNT_NAME_MAX}
                  placeholder="Örn: Merkez TRY Nakit Kasa veya Garanti Ticari"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Hesap Türü
                  </label>
                  <select
                    value={accountType}
                    onChange={(e) => setAccountType(e.target.value as AccountingAccountType)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm bg-white"
                  >
                    {(Object.keys(ACCOUNTING_ACCOUNT_TYPE_LABELS) as AccountingAccountType[]).map(
                      (t) => (
                        <option key={t} value={t}>
                          {ACCOUNTING_ACCOUNT_TYPE_LABELS[t]}
                        </option>
                      )
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Para Birimi
                  </label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono bg-white"
                  >
                    <option value="TRY">TRY</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Açılış Bakiyesi ({currency})
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={openingBalance}
                    onChange={(e) => setOpeningBalance(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono tabular-nums"
                  />
                </div>
                {accountType === 'kredi_karti' && (
                  <div>
                    <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                      Kart Limiti ({currency})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={creditLimit}
                      onChange={(e) => setCreditLimit(e.target.value)}
                      className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono tabular-nums"
                    />
                  </div>
                )}
              </div>

              {(accountType === 'banka' || accountType === 'kredi_karti' || accountType === 'pos_bloke') && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                      Banka Adı
                    </label>
                    <input
                      type="text"
                      maxLength={SCHEMA_LIMITS.BANK_NAME_MAX}
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                      IBAN / Kart Son 4
                    </label>
                    <input
                      type="text"
                      maxLength={SCHEMA_LIMITS.IBAN_MAX}
                      value={iban}
                      onChange={(e) => setIban(e.target.value)}
                      className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono"
                    />
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-[#0B2239] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="w-4 h-4 accent-[#0066B3]"
                />
                <span>Hızlı işlemlerde varsayılan hesap olarak seç</span>
              </label>

              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1">Notlar</label>
                <textarea
                  rows={2}
                  maxLength={SCHEMA_LIMITS.NOTES_MAX}
                  value={accNotes}
                  onChange={(e) => setAccNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-[#DCE3EC] rounded-lg text-sm"
                />
              </div>

              <div className="pt-3 border-t border-[#DCE3EC] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAccountModalOpen(false)}
                  className="min-h-[42px] px-4 border border-[#DCE3EC] rounded-lg text-xs font-semibold text-[#0B2239] cursor-pointer"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  disabled={accSubmitting}
                  className="min-h-[42px] px-5 bg-[#0066B3] hover:bg-[#00508E] text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {accSubmitting ? 'Kaydediliyor…' : 'Kaydet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hesaplar Arası Virman Modal */}
      {transferModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0B2239]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-[#DCE3EC] overflow-hidden">
            <div className="px-5 py-4 bg-[#0B2239] text-white border-b-2 border-[#007A53] flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Hesaplar Arası Virman / Kart Borcu Ödeme
              </h3>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitTransfer} className="p-5 space-y-4">
              {transferError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                  {transferError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                  Çıkış Yapılacak Hesap (Kaynak) *
                </label>
                <select
                  value={fromAccountId}
                  onChange={(e) => {
                    const nextFrom = e.target.value;
                    setFromAccountId(nextFrom);
                    const f = accounts.find((a) => a.id === nextFrom);
                    const compatible = accounts.find(
                      (a) => a.id !== nextFrom && (!f || a.currency === f.currency)
                    );
                    if (compatible && (toAccountId === nextFrom || accounts.find((x) => x.id === toAccountId)?.currency !== f?.currency)) {
                      setToAccountId(compatible.id);
                    }
                  }}
                  className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm bg-white"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({acc.currency})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                  Giriş Yapılacak Hesap (Hedef) *
                </label>
                <select
                  value={toAccountId}
                  onChange={(e) => setToAccountId(e.target.value)}
                  className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm bg-white"
                >
                  {matchingToAccounts.length === 0 ? (
                    <option value="">Aynı para biriminde başka hesap bulunamadı</option>
                  ) : (
                    matchingToAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({acc.currency})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Tutar ({fromAccSelected?.currency || 'TRY'}) *
                  </label>
                  <input
                    type="number"
                    required
                    min={0.01}
                    step="any"
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    EFT / Masraf
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={transferFee}
                    onChange={(e) => setTransferFee(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">Tarih *</label>
                  <input
                    type="date"
                    required
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    className="w-full min-h-[42px] px-2.5 border border-[#DCE3EC] rounded-lg text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1">Açıklama</label>
                <input
                  type="text"
                  maxLength={200}
                  placeholder="Örn: Kredi kartı dönem borcu ödemesi veya nakit yatırma"
                  value={transferDesc}
                  onChange={(e) => setTransferDesc(e.target.value)}
                  className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm"
                />
              </div>

              <div className="pt-3 border-t border-[#DCE3EC] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTransferModalOpen(false)}
                  className="min-h-[42px] px-4 border border-[#DCE3EC] rounded-lg text-xs font-semibold text-[#0B2239] cursor-pointer"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  disabled={transferSubmitting || matchingToAccounts.length === 0}
                  className="min-h-[42px] px-5 bg-[#007A53] hover:bg-[#006344] text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {transferSubmitting ? 'İşleniyor…' : 'Virmanı Kaydet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Gün Sonu Kasa Sayımı & Mutabakat Modal */}
      {reconcileTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#0B2239]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-[#DCE3EC] overflow-hidden">
            <div className="px-5 py-4 bg-[#0B2239] text-white border-b-2 border-[#007A53] flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Gün Sonu Kasa Sayımı · {reconcileTarget.account.name}
              </h3>
              <button
                type="button"
                onClick={() => setReconcileTarget(null)}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitReconcile} className="p-5 space-y-4">
              <div className="p-3 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg flex items-center justify-between text-xs">
                <span className="text-[#4E5D6C]">Sistemdeki Beklenen Bakiye:</span>
                <span className="font-mono font-bold text-[#0B2239] tabular-nums">
                  {formatCurrency(reconcileTarget.liveBalance, reconcileTarget.account.currency)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Fiili Sayılan Bakiye *
                  </label>
                  <input
                    type="number"
                    required
                    step="any"
                    value={countedValue}
                    onChange={(e) => setCountedValue(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-[#DCE3EC] rounded-lg text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                    Sayım Tarihi
                  </label>
                  <input
                    type="date"
                    required
                    value={reconcileDate}
                    onChange={(e) => setReconcileDate(e.target.value)}
                    className="w-full min-h-[42px] px-2.5 border border-[#DCE3EC] rounded-lg text-xs font-mono"
                  />
                </div>
              </div>

              {(() => {
                const diff = Number(((Number(countedValue) || 0) - reconcileTarget.liveBalance).toFixed(2));
                return (
                  <div className="text-xs font-mono tabular-nums">
                    Mutabakat Farkı:{' '}
                    <span
                      className={
                        diff === 0
                          ? 'text-[#007A53] font-bold'
                          : 'text-amber-700 font-bold'
                      }
                    >
                      {diff > 0 ? '+' : ''}
                      {formatCurrency(diff, reconcileTarget.account.currency)}
                    </span>
                  </div>
                );
              })()}

              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                  Mutabakat Notu
                </label>
                <textarea
                  rows={2}
                  maxLength={SCHEMA_LIMITS.NOTES_MAX}
                  value={reconcileNote}
                  onChange={(e) => setReconcileNote(e.target.value)}
                  className="w-full px-3 py-2 border border-[#DCE3EC] rounded-lg text-sm"
                />
              </div>

              <div className="pt-3 border-t border-[#DCE3EC] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReconcileTarget(null)}
                  className="min-h-[42px] px-4 border border-[#DCE3EC] rounded-lg text-xs font-semibold text-[#0B2239] cursor-pointer"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  disabled={reconcileSubmitting}
                  className="min-h-[42px] px-5 bg-[#007A53] hover:bg-[#006344] text-white rounded-lg text-xs font-semibold cursor-pointer"
                >
                  {reconcileSubmitting ? 'Kaydediliyor…' : 'Sayımı Onayla'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
