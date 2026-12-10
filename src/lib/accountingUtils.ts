import {
  ACCOUNTING_ENTRY_CATEGORY_LABELS,
  AccountingAccount,
  AccountingCheque,
  AccountingEntry,
  AccountingEntryCategory,
  AccountingGoal,
  AccountingRecurring,
  AccountingRecurringFrequency,
  AccountingTransfer,
  CurrencyCode,
} from '../types/tender';
import { addDaysToDateStr, getTodayDateStr } from './trackingAndCalendar';
import { trEquals, trLower } from './turkishSearch';

export const CURRENCIES: CurrencyCode[] = ['TRY', 'USD', 'EUR'];

export function isIncomeEntryType(entryType: AccountingEntry['entryType']): boolean {
  return entryType === 'satis_faturasi' || entryType === 'tahsilat';
}

/**
 * Legacy entries stored before category support will receive a smart inferred category
 * based on entryType and keywords in title/notes so dashboards & budgets stay accurate.
 */
export function inferEntryCategory(entry: Pick<AccountingEntry, 'category' | 'entryType' | 'title' | 'notes'>): AccountingEntryCategory {
  if (entry.category && entry.category in ACCOUNTING_ENTRY_CATEGORY_LABELS) {
    return entry.category;
  }
  if (entry.entryType === 'satis_faturasi' || entry.entryType === 'tahsilat') {
    return 'satis_hakedis';
  }
  if (entry.entryType === 'alis_faturasi') {
    return 'mal_alimi';
  }
  const text = trLower(`${entry.title || ''} ${entry.notes || ''}`);
  if (/(maaş|maas|personel|prim|avans|bordro)/.test(text)) return 'personel_maas';
  if (/(kira|aidat|ofis kira|depo kira)/.test(text)) return 'kira_aidat';
  if (/(vergi|kdv|stopaj|sgk|bağkur|harç|harc|damga|muhtasar)/.test(text)) return 'vergi_sgk';
  if (/(yakıt|yakit|benzin|mazot|motorin|ogs|hgs|ulaşım|ulasim|bilet)/.test(text)) return 'yakit_ulasim';
  if (/(nakliye|kargo|lojistik|hammaliye|taşımacılık|tasimacilik)/.test(text)) return 'nakliye_lojistik';
  if (/(elektrik|su |doğalgaz|dogalgaz|internet|telefon|abonelik|fatura)/.test(text)) return 'fatura_abonelik';
  if (/(komisyon|havale ücreti|eft|banka masraf|pos kesinti)/.test(text)) return 'banka_komisyon';
  if (/(taşeron|taseron|montaj|bakım|servis|danışmanlık|danismanlik)/.test(text)) return 'taseron_hizmet';
  if (entry.entryType === 'gider') return 'ofis_genel';
  return 'diger';
}

export function advanceRecurringDueDate(
  isoDate: string,
  frequency: AccountingRecurringFrequency
): string {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : getTodayDateStr();
  if (frequency === 'haftalik') {
    return addDaysToDateStr(safe, 7);
  }
  const [yStr, mStr, dStr] = safe.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1; // 0..11
  const day = Number(dStr);

  const monthDelta = frequency === 'aylik' ? 1 : frequency === 'uc_aylik' ? 3 : 12;
  const targetTotalMonths = year * 12 + monthIdx + monthDelta;
  const targetYear = Math.floor(targetTotalMonths / 12);
  const targetMonthIdx = targetTotalMonths % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIdx + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return `${targetYear}-${String(targetMonthIdx + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function getEffectiveCashImpactAmount(entry: AccountingEntry): number {
  if (entry.paymentStatus === 'iptal' || entry.paymentStatus === 'bekliyor') {
    return 0;
  }
  if (entry.paymentStatus === 'odendi') {
    return entry.paidAmount > 0 ? entry.paidAmount : entry.totalAmount;
  }
  // 'kismi'
  return Math.max(0, entry.paidAmount || 0);
}

export interface ComputedAccountBalance {
  account: AccountingAccount;
  inflows: number;
  outflows: number;
  transfersIn: number;
  transfersOut: number;
  transferFees: number;
  liveBalance: number;
  creditUsed: number;
  creditAvailable: number;
  creditUtilizationPct: number;
  movementCount: number;
}

export interface CurrencyLiquiditySummary {
  currency: CurrencyCode;
  cashBalance: number;
  bankBalance: number;
  posBalance: number;
  creditCardDebt: number;
  netLiquidPosition: number;
  totalReceivables: number;
  totalPayables: number;
  activeIncomeCheques: number;
  activeOutgoingCheques: number;
}

export function computeAccountBalances(
  accounts: AccountingAccount[],
  entries: AccountingEntry[],
  transfers: AccountingTransfer[]
): ComputedAccountBalance[] {
  const map = new Map<string, ComputedAccountBalance>();

  for (const acc of accounts) {
    map.set(acc.id, {
      account: acc,
      inflows: 0,
      outflows: 0,
      transfersIn: 0,
      transfersOut: 0,
      transferFees: 0,
      liveBalance: acc.openingBalance || 0,
      creditUsed: 0,
      creditAvailable: acc.creditLimit || 0,
      creditUtilizationPct: 0,
      movementCount: 0,
    });
  }

  for (const entry of entries) {
    if (!entry.accountId) continue;
    const item = map.get(entry.accountId);
    if (!item) continue;
    const cashAmt = getEffectiveCashImpactAmount(entry);
    if (cashAmt <= 0) continue;

    if (entry.currency !== item.account.currency) continue;

    item.movementCount += 1;
    if (isIncomeEntryType(entry.entryType)) {
      item.inflows += cashAmt;
    } else {
      item.outflows += cashAmt;
    }
  }

  for (const tr of transfers) {
    const fromItem = map.get(tr.fromAccountId);
    const toItem = map.get(tr.toAccountId);

    if (fromItem && tr.currency === fromItem.account.currency) {
      fromItem.transfersOut += tr.amount;
      fromItem.transferFees += tr.feeAmount || 0;
      fromItem.movementCount += 1;
    }
    if (toItem && tr.currency === toItem.account.currency) {
      toItem.transfersIn += tr.amount;
      toItem.movementCount += 1;
    }
  }

  const results: ComputedAccountBalance[] = [];
  for (const item of map.values()) {
    const liveBalance =
      (item.account.openingBalance || 0) +
      item.inflows +
      item.transfersIn -
      item.outflows -
      item.transfersOut -
      item.transferFees;

    item.liveBalance = Number(liveBalance.toFixed(2));
    if (item.account.accountType === 'kredi_karti') {
      const debt = liveBalance < 0 ? Math.abs(liveBalance) : 0;
      item.creditUsed = Number(debt.toFixed(2));
      item.creditAvailable = Number(Math.max(0, (item.account.creditLimit || 0) - debt).toFixed(2));
      item.creditUtilizationPct =
        item.account.creditLimit > 0
          ? Math.min(100, Math.round((debt / item.account.creditLimit) * 100))
          : 0;
    }
    results.push(item);
  }

  return results;
}

export function computeCurrencyLiquiditySummary(
  computedAccounts: ComputedAccountBalance[],
  entries: AccountingEntry[],
  cheques: AccountingCheque[]
): Record<CurrencyCode, CurrencyLiquiditySummary> {
  const init = (currency: CurrencyCode): CurrencyLiquiditySummary => ({
    currency,
    cashBalance: 0,
    bankBalance: 0,
    posBalance: 0,
    creditCardDebt: 0,
    netLiquidPosition: 0,
    totalReceivables: 0,
    totalPayables: 0,
    activeIncomeCheques: 0,
    activeOutgoingCheques: 0,
  });

  const out: Record<CurrencyCode, CurrencyLiquiditySummary> = {
    TRY: init('TRY'),
    USD: init('USD'),
    EUR: init('EUR'),
  };

  for (const bal of computedAccounts) {
    const bucket = out[bal.account.currency];
    if (!bucket) continue;
    if (bal.account.accountType === 'kasa') bucket.cashBalance += bal.liveBalance;
    else if (bal.account.accountType === 'banka') bucket.bankBalance += bal.liveBalance;
    else if (bal.account.accountType === 'pos_bloke') bucket.posBalance += bal.liveBalance;
    else if (bal.account.accountType === 'kredi_karti') {
      bucket.creditCardDebt += bal.creditUsed;
    }
  }

  for (const e of entries) {
    if (e.paymentStatus === 'iptal') continue;
    const bucket = out[e.currency];
    if (!bucket) continue;
    const remaining = Math.max(0, (e.totalAmount || 0) - (e.paidAmount || 0));
    if (e.entryType === 'satis_faturasi' && e.paymentStatus !== 'odendi') {
      bucket.totalReceivables += remaining;
    } else if (
      (e.entryType === 'alis_faturasi' || e.entryType === 'gider') &&
      e.paymentStatus !== 'odendi'
    ) {
      bucket.totalPayables += remaining;
    }
  }

  for (const ch of cheques) {
    const bucket = out[ch.currency];
    if (!bucket) continue;
    if (ch.status === 'portfoyde' || ch.status === 'tahsile_verildi') {
      if (ch.direction === 'alinan') bucket.activeIncomeCheques += ch.amount || 0;
      else bucket.activeOutgoingCheques += ch.amount || 0;
    }
  }

  for (const cur of CURRENCIES) {
    const b = out[cur];
    b.netLiquidPosition = Number(
      (b.cashBalance + b.bankBalance + b.posBalance - b.creditCardDebt).toFixed(2)
    );
  }

  return out;
}

export interface MonthlyCashflowPoint {
  monthKey: string; // YYYY-MM
  label: string;
  income: number;
  expense: number;
  net: number;
}

export interface CategorySpendItem {
  category: AccountingEntryCategory;
  label: string;
  amount: number;
  percentage: number;
}

export interface GoalProgressItem {
  goal: AccountingGoal;
  spentOrSaved: number;
  percentage: number;
  isExceeded: boolean;
}

export interface CashflowDashboardSummary {
  currency: CurrencyCode;
  monthKey: string;
  monthIncome: number;
  monthExpense: number;
  monthNet: number;
  breakEvenRatioPct: number; // monthIncome / monthExpense * 100
  yearIncome: number;
  yearExpense: number;
  overdueInvoicesCount: number;
  overdueInvoicesAmount: number;
  monthlyTrend: MonthlyCashflowPoint[];
  topExpenseCategories: CategorySpendItem[];
  upcomingRecurring: (AccountingRecurring & { daysLeft: number })[];
  goalProgress: GoalProgressItem[];
}

const SHORT_MONTHS_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

export function computeCashflowDashboardSummary(
  entries: AccountingEntry[],
  recurring: AccountingRecurring[],
  goals: AccountingGoal[],
  currency: CurrencyCode,
  referenceDateStr = getTodayDateStr()
): CashflowDashboardSummary {
  const monthKey = referenceDateStr.slice(0, 7);
  const yearKey = referenceDateStr.slice(0, 4);

  const [refY, refM] = monthKey.split('-').map(Number);
  const monthKeys: string[] = [];
  for (let i = 5; i >= 0; i -= 1) {
    const totalM = refY * 12 + (refM - 1) - i;
    const y = Math.floor(totalM / 12);
    const m = (totalM % 12) + 1;
    monthKeys.push(`${y}-${String(m).padStart(2, '0')}`);
  }

  const trendMap = new Map<string, MonthlyCashflowPoint>();
  for (const mk of monthKeys) {
    const [, mPart] = mk.split('-');
    const mIdx = Number(mPart) - 1;
    trendMap.set(mk, {
      monthKey: mk,
      label: SHORT_MONTHS_TR[mIdx] || mk,
      income: 0,
      expense: 0,
      net: 0,
    });
  }

  let monthIncome = 0;
  let monthExpense = 0;
  let yearIncome = 0;
  let yearExpense = 0;
  let overdueInvoicesCount = 0;
  let overdueInvoicesAmount = 0;

  const categorySpendMap = new Map<AccountingEntryCategory, number>();

  for (const e of entries) {
    if (e.currency !== currency || e.paymentStatus === 'iptal') continue;
    const amt = e.totalAmount || 0;
    const eMonth = (e.entryDate || '').slice(0, 7);
    const eYear = (e.entryDate || '').slice(0, 4);
    const income = isIncomeEntryType(e.entryType);

    if (eYear === yearKey) {
      if (income) yearIncome += amt;
      else yearExpense += amt;
    }

    if (eMonth === monthKey) {
      if (income) {
        monthIncome += amt;
      } else {
        monthExpense += amt;
        const cat = inferEntryCategory(e);
        categorySpendMap.set(cat, (categorySpendMap.get(cat) || 0) + amt);
      }
    }

    const bucket = trendMap.get(eMonth);
    if (bucket) {
      if (income) bucket.income += amt;
      else bucket.expense += amt;
      bucket.net = bucket.income - bucket.expense;
    }

    if (
      e.dueDate &&
      e.dueDate < referenceDateStr &&
      e.paymentStatus !== 'odendi' &&
      (e.entryType === 'alis_faturasi' || e.entryType === 'satis_faturasi' || e.entryType === 'gider')
    ) {
      overdueInvoicesCount += 1;
      overdueInvoicesAmount += Math.max(0, amt - (e.paidAmount || 0));
    }
  }

  const breakEvenRatioPct =
    monthExpense > 0
      ? Math.round((monthIncome / monthExpense) * 100)
      : monthIncome > 0
      ? 100
      : 0;

  const totalMonthExpense = Math.max(1, monthExpense);
  const topExpenseCategories: CategorySpendItem[] = Array.from(categorySpendMap.entries())
    .map(([category, amount]) => ({
      category,
      label: ACCOUNTING_ENTRY_CATEGORY_LABELS[category] || category,
      amount,
      percentage: Math.round((amount / totalMonthExpense) * 100),
    }))
    .sort((a, b) => b.amount - a.amount);

  const refMs = Date.parse(`${referenceDateStr}T00:00:00Z`);
  const upcomingRecurring = recurring
    .filter((r) => r.isActive && r.currency === currency)
    .map((r) => {
      const dueMs = Date.parse(`${r.nextDueDate}T00:00:00Z`);
      const daysLeft = Number.isFinite(dueMs) && Number.isFinite(refMs)
        ? Math.round((dueMs - refMs) / 86400000)
        : 0;
      return { ...r, daysLeft };
    })
    .filter((r) => r.daysLeft <= 30)
    .sort((a, b) => a.daysLeft - b.daysLeft);

  const goalProgress: GoalProgressItem[] = goals
    .filter((g) => g.currency === currency)
    .map((g) => {
      const spentOrSaved =
        g.goalType === 'butce_limiti'
          ? categorySpendMap.get(g.category) || 0
          : g.currentAmount || 0;
      const pct =
        g.targetAmount > 0 ? Math.round((spentOrSaved / g.targetAmount) * 100) : 0;
      return {
        goal: g,
        spentOrSaved,
        percentage: pct,
        isExceeded: g.goalType === 'butce_limiti' && spentOrSaved > g.targetAmount,
      };
    });

  return {
    currency,
    monthKey,
    monthIncome,
    monthExpense,
    monthNet: monthIncome - monthExpense,
    breakEvenRatioPct,
    yearIncome,
    yearExpense,
    overdueInvoicesCount,
    overdueInvoicesAmount,
    monthlyTrend: Array.from(trendMap.values()),
    topExpenseCategories,
    upcomingRecurring,
    goalProgress,
  };
}

export interface CompanyStatementLine {
  entry: AccountingEntry;
  debit: number; // Firma bize borçlanır (Satış faturası, verilen ödeme)
  credit: number; // Biz firmaya borçlanırız / firma öder (Alış faturası, gider, tahsilat)
  runningBalance: number; // + => firma bize borçlu (alacağımız), - => biz firmaya borçluyuz (borcumuz)
}

export interface CompanyStatementSummary {
  companyName: string;
  byCurrency: Record<
    CurrencyCode,
    {
      lines: CompanyStatementLine[];
      totalDebit: number;
      totalCredit: number;
      netBalance: number;
      openInvoicesCount: number;
      openChequesCount: number;
      openChequesAmount: number;
    }
  >;
}

export function computeCompanyStatement(
  companyId: string,
  companyName: string,
  entries: AccountingEntry[],
  cheques: AccountingCheque[]
): CompanyStatementSummary {
  const matchesCompany = (recCompanyId: string, recCompanyName: string) =>
    (companyId && recCompanyId === companyId) || trEquals(recCompanyName, companyName);

  const initBucket = () => ({
    lines: [] as CompanyStatementLine[],
    totalDebit: 0,
    totalCredit: 0,
    netBalance: 0,
    openInvoicesCount: 0,
    openChequesCount: 0,
    openChequesAmount: 0,
  });

  const byCurrency: CompanyStatementSummary['byCurrency'] = {
    TRY: initBucket(),
    USD: initBucket(),
    EUR: initBucket(),
  };

  const matchedEntries = entries
    .filter((e) => e.paymentStatus !== 'iptal' && matchesCompany(e.companyId, e.companyName))
    .sort((a, b) => (a.entryDate || '').localeCompare(b.entryDate || ''));

  for (const e of matchedEntries) {
    const bucket = byCurrency[e.currency];
    if (!bucket) continue;

    let debit = 0;
    let credit = 0;
    const total = e.totalAmount || 0;
    const paid = e.paidAmount || 0;

    if (e.entryType === 'satis_faturasi') {
      debit = total;
      if (paid > 0) credit = paid;
      if (e.paymentStatus !== 'odendi') bucket.openInvoicesCount += 1;
    } else if (e.entryType === 'alis_faturasi' || e.entryType === 'gider') {
      credit = total;
      if (paid > 0) debit = paid;
      if (e.paymentStatus !== 'odendi') bucket.openInvoicesCount += 1;
    } else if (e.entryType === 'tahsilat') {
      credit = total;
    } else if (e.entryType === 'odeme') {
      debit = total;
    }

    bucket.totalDebit += debit;
    bucket.totalCredit += credit;
    bucket.netBalance = Number((bucket.netBalance + debit - credit).toFixed(2));
    bucket.lines.push({
      entry: e,
      debit,
      credit,
      runningBalance: bucket.netBalance,
    });
  }

  for (const ch of cheques) {
    if (!matchesCompany(ch.companyId, ch.companyName)) continue;
    const bucket = byCurrency[ch.currency];
    if (!bucket) continue;
    if (ch.status === 'portfoyde' || ch.status === 'tahsile_verildi') {
      bucket.openChequesCount += 1;
      bucket.openChequesAmount += ch.amount || 0;
    }
  }

  return { companyName, byCurrency };
}

export interface FilteredStatementBucket {
  openingBalance: number;
  hasPriorActivity: boolean;
  lines: CompanyStatementLine[];
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  openInvoicesCount: number;
  openChequesCount: number;
  openChequesAmount: number;
}

export function buildFilteredStatementBucket(
  statement: CompanyStatementSummary,
  currency: CurrencyCode,
  dateFrom?: string,
  dateTo?: string
): FilteredStatementBucket {
  const bucket = statement.byCurrency[currency];
  const from = (dateFrom || '').trim();
  const to = (dateTo || '').trim();

  if (!from && !to) {
    return {
      openingBalance: 0,
      hasPriorActivity: false,
      lines: bucket.lines,
      totalDebit: bucket.totalDebit,
      totalCredit: bucket.totalCredit,
      closingBalance: bucket.netBalance,
      openInvoicesCount: bucket.openInvoicesCount,
      openChequesCount: bucket.openChequesCount,
      openChequesAmount: bucket.openChequesAmount,
    };
  }

  let openingBalance = 0;
  let hasPriorActivity = false;
  const lines: CompanyStatementLine[] = [];
  let totalDebit = 0;
  let totalCredit = 0;
  let openInvoicesCount = 0;

  for (const line of bucket.lines) {
    const entryDate = line.entry.entryDate || '';
    if (from && entryDate < from) {
      openingBalance = Number((openingBalance + line.debit - line.credit).toFixed(2));
      hasPriorActivity = true;
      continue;
    }
    if (to && entryDate > to) {
      continue;
    }
    lines.push(line);
    totalDebit = Number((totalDebit + line.debit).toFixed(2));
    totalCredit = Number((totalCredit + line.credit).toFixed(2));
    if (
      (line.entry.entryType === 'satis_faturasi' ||
        line.entry.entryType === 'alis_faturasi' ||
        line.entry.entryType === 'gider') &&
      line.entry.paymentStatus !== 'odendi'
    ) {
      openInvoicesCount += 1;
    }
  }

  const closingBalance = Number((openingBalance + totalDebit - totalCredit).toFixed(2));

  return {
    openingBalance,
    hasPriorActivity,
    lines,
    totalDebit,
    totalCredit,
    closingBalance,
    openInvoicesCount,
    openChequesCount: bucket.openChequesCount,
    openChequesAmount: bucket.openChequesAmount,
  };
}

