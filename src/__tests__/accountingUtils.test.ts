import { describe, it, expect } from 'vitest';
import {
  advanceRecurringDueDate,
  buildFilteredStatementBucket,
  computeAccountBalances,
  computeCashflowDashboardSummary,
  computeCompanyStatement,
  computeCurrencyLiquiditySummary,
  inferEntryCategory,
} from '../lib/accountingUtils';
import {
  AccountingAccount,
  AccountingCheque,
  AccountingEntry,
  AccountingGoal,
  AccountingRecurring,
  AccountingTransfer,
} from '../types/tender';

const baseAccount = (overrides: Partial<AccountingAccount>): AccountingAccount => ({
  id: 'acc_1',
  ownerId: 'owner_1',
  name: 'Merkez Kasa',
  accountType: 'kasa',
  currency: 'TRY',
  openingBalance: 10000,
  creditLimit: 0,
  bankName: '',
  iban: '',
  isDefault: true,
  lastCountedBalance: 10000,
  lastCountedAt: '',
  lastCountDiff: 0,
  notes: '',
  ...overrides,
});

const baseEntry = (overrides: Partial<AccountingEntry>): AccountingEntry => ({
  id: 'muh_1',
  ownerId: 'owner_1',
  entryType: 'gider',
  companyId: 'car_1',
  companyName: 'ABC A.Ş.',
  invoiceNo: 'FTR-01',
  title: 'Test İşlem',
  stockNumber: '',
  partNumber: '',
  quantity: 1,
  unit: 'Adet',
  unitPrice: 1000,
  vatRate: 20,
  subtotalAmount: 1000,
  vatAmount: 200,
  totalAmount: 1200,
  paidAmount: 1200,
  currency: 'TRY',
  entryDate: '2026-04-10',
  dueDate: '',
  paymentMethod: 'nakit',
  paymentStatus: 'odendi',
  tenderId: '',
  tenderTrackingCode: '',
  notes: '',
  ...overrides,
});

describe('accountingUtils', () => {
  it('advances recurring due dates accurately including month-end clamping and leap years', () => {
    expect(advanceRecurringDueDate('2026-04-10', 'haftalik')).toBe('2026-04-17');
    expect(advanceRecurringDueDate('2026-01-31', 'aylik')).toBe('2026-02-28');
    expect(advanceRecurringDueDate('2024-01-31', 'aylik')).toBe('2024-02-29');
    expect(advanceRecurringDueDate('2026-01-31', 'uc_aylik')).toBe('2026-04-30');
    expect(advanceRecurringDueDate('2024-02-29', 'yillik')).toBe('2025-02-28');
  });

  it('infers categories sensibly for legacy entries without category', () => {
    expect(inferEntryCategory(baseEntry({ entryType: 'satis_faturasi', title: 'Hakediş' }))).toBe(
      'satis_hakedis'
    );
    expect(inferEntryCategory(baseEntry({ entryType: 'gider', title: 'Mart Personel Maaş' }))).toBe(
      'personel_maas'
    );
    expect(inferEntryCategory(baseEntry({ entryType: 'gider', title: 'Araç Motorin Yakıt' }))).toBe(
      'yakit_ulasim'
    );
    expect(
      inferEntryCategory(baseEntry({ entryType: 'gider', title: 'X', category: 'kira_aidat' }))
    ).toBe('kira_aidat');
  });

  it('computes live balances across kasa, bank, credit card, transfers and fees', () => {
    const accounts: AccountingAccount[] = [
      baseAccount({ id: 'acc_cash', name: 'Merkez Kasa', accountType: 'kasa', openingBalance: 10000 }),
      baseAccount({ id: 'acc_bank', name: 'Garanti Banka', accountType: 'banka', openingBalance: 50000 }),
      baseAccount({
        id: 'acc_card',
        name: 'Şirket Kartı',
        accountType: 'kredi_karti',
        openingBalance: 0,
        creditLimit: 40000,
      }),
    ];

    const entries: AccountingEntry[] = [
      baseEntry({
        id: 'e1',
        entryType: 'satis_faturasi',
        accountId: 'acc_bank',
        totalAmount: 20000,
        paidAmount: 20000,
        paymentStatus: 'odendi',
      }),
      baseEntry({
        id: 'e2',
        entryType: 'gider',
        accountId: 'acc_cash',
        totalAmount: 2500,
        paidAmount: 2500,
        paymentStatus: 'odendi',
      }),
      baseEntry({
        id: 'e3',
        entryType: 'gider',
        accountId: 'acc_card',
        totalAmount: 10000,
        paidAmount: 10000,
        paymentStatus: 'odendi',
      }),
      baseEntry({
        id: 'e4',
        entryType: 'alis_faturasi',
        accountId: 'acc_bank',
        totalAmount: 5000,
        paidAmount: 0,
        paymentStatus: 'bekliyor', // bekliyor should not touch cash balance yet
      }),
    ];

    const transfers: AccountingTransfer[] = [
      {
        id: 'tr_1',
        ownerId: 'owner_1',
        fromAccountId: 'acc_bank',
        fromAccountName: 'Garanti Banka',
        toAccountId: 'acc_card',
        toAccountName: 'Şirket Kartı',
        amount: 4000,
        feeAmount: 25,
        currency: 'TRY',
        transferDate: '2026-04-12',
        description: 'Kart borç ödemesi',
      },
    ];

    const balances = computeAccountBalances(accounts, entries, transfers);
    const cash = balances.find((b) => b.account.id === 'acc_cash')!;
    const bank = balances.find((b) => b.account.id === 'acc_bank')!;
    const card = balances.find((b) => b.account.id === 'acc_card')!;

    expect(cash.liveBalance).toBe(7500); // 10000 - 2500
    expect(bank.liveBalance).toBe(65975); // 50000 + 20000 - 4000 - 25
    expect(card.liveBalance).toBe(-6000); // -10000 + 4000
    expect(card.creditUsed).toBe(6000);
    expect(card.creditAvailable).toBe(34000);

    const liquidity = computeCurrencyLiquiditySummary(balances, entries, []);
    expect(liquidity.TRY.cashBalance).toBe(7500);
    expect(liquidity.TRY.bankBalance).toBe(65975);
    expect(liquidity.TRY.creditCardDebt).toBe(6000);
    expect(liquidity.TRY.netLiquidPosition).toBe(7500 + 65975 - 6000);
    expect(liquidity.TRY.totalPayables).toBe(5000);
  });

  it('computes cashflow dashboard summary, break-even ratio, and budget utilization', () => {
    const entries: AccountingEntry[] = [
      baseEntry({
        id: 'e1',
        entryType: 'satis_faturasi',
        category: 'satis_hakedis',
        totalAmount: 15000,
        paidAmount: 15000,
        entryDate: '2026-04-05',
      }),
      baseEntry({
        id: 'e2',
        entryType: 'gider',
        category: 'yakit_ulasim',
        totalAmount: 6000,
        paidAmount: 6000,
        entryDate: '2026-04-08',
      }),
      baseEntry({
        id: 'e3',
        entryType: 'alis_faturasi',
        category: 'mal_alimi',
        totalAmount: 4000,
        paidAmount: 1000,
        paymentStatus: 'kismi',
        entryDate: '2026-04-09',
        dueDate: '2026-04-01', // overdue relative to 2026-04-15
      }),
    ];

    const recurring: AccountingRecurring[] = [
      {
        id: 'rec_1',
        ownerId: 'owner_1',
        direction: 'gider',
        title: 'Ofis Kirası',
        category: 'kira_aidat',
        companyId: '',
        companyName: 'Mal Sahibi',
        accountId: '',
        accountName: '',
        amount: 25000,
        vatRate: 0,
        currency: 'TRY',
        frequency: 'aylik',
        nextDueDate: '2026-04-20',
        lastPaidDate: '',
        remainingInstallments: 0,
        paymentMethod: 'banka_havale',
        isActive: true,
        notes: '',
      },
    ];

    const goals: AccountingGoal[] = [
      {
        id: 'goal_1',
        ownerId: 'owner_1',
        goalType: 'butce_limiti',
        title: 'Yakıt Bütçesi',
        category: 'yakit_ulasim',
        linkedAccountId: '',
        targetAmount: 5000,
        currentAmount: 0,
        currency: 'TRY',
        targetDate: '',
        notes: '',
      },
    ];

    const summary = computeCashflowDashboardSummary(entries, recurring, goals, 'TRY', '2026-04-15');
    expect(summary.monthIncome).toBe(15000);
    expect(summary.monthExpense).toBe(10000);
    expect(summary.monthNet).toBe(5000);
    expect(summary.breakEvenRatioPct).toBe(150);
    expect(summary.overdueInvoicesCount).toBe(1);
    expect(summary.overdueInvoicesAmount).toBe(3000);
    expect(summary.upcomingRecurring).toHaveLength(1);
    expect(summary.upcomingRecurring[0].daysLeft).toBe(5);
    expect(summary.goalProgress[0].spentOrSaved).toBe(6000);
    expect(summary.goalProgress[0].isExceeded).toBe(true);
  });

  it('computes company statement chronological debit/credit running balance', () => {
    const entries: AccountingEntry[] = [
      baseEntry({
        id: 'e1',
        entryType: 'satis_faturasi',
        companyId: 'c1',
        companyName: 'Kurum X',
        totalAmount: 10000,
        paidAmount: 0,
        paymentStatus: 'bekliyor',
        entryDate: '2026-04-01',
      }),
      baseEntry({
        id: 'e2',
        entryType: 'tahsilat',
        companyId: 'c1',
        companyName: 'Kurum X',
        totalAmount: 4000,
        paidAmount: 4000,
        paymentStatus: 'odendi',
        entryDate: '2026-04-05',
      }),
    ];
    const cheques: AccountingCheque[] = [
      {
        id: 'ch1',
        ownerId: 'owner_1',
        direction: 'alinan',
        chequeNo: '9911',
        bankName: 'İş Bankası',
        branchName: '',
        drawerName: 'Kurum X',
        companyId: 'c1',
        companyName: 'Kurum X',
        endorsedTo: '',
        issueDate: '2026-04-05',
        dueDate: '2026-06-05',
        amount: 6000,
        currency: 'TRY',
        status: 'portfoyde',
        tenderId: '',
        tenderTrackingCode: '',
        notes: '',
      },
    ];

    const stmt = computeCompanyStatement('c1', 'Kurum X', entries, cheques);
    expect(stmt.byCurrency.TRY.totalDebit).toBe(10000);
    expect(stmt.byCurrency.TRY.totalCredit).toBe(4000);
    expect(stmt.byCurrency.TRY.netBalance).toBe(6000);
    expect(stmt.byCurrency.TRY.openInvoicesCount).toBe(1);
    expect(stmt.byCurrency.TRY.openChequesCount).toBe(1);
    expect(stmt.byCurrency.TRY.openChequesAmount).toBe(6000);
  });

  it('computes period-filtered statement bucket with prior opening balance carryover', () => {
    const entries: AccountingEntry[] = [
      baseEntry({
        id: 'e_prior',
        entryType: 'satis_faturasi',
        companyId: 'c1',
        companyName: 'Kurum X',
        totalAmount: 10000,
        paidAmount: 0,
        paymentStatus: 'bekliyor',
        entryDate: '2026-03-25',
      }),
      baseEntry({
        id: 'e_in_range',
        entryType: 'tahsilat',
        companyId: 'c1',
        companyName: 'Kurum X',
        totalAmount: 4000,
        paidAmount: 4000,
        paymentStatus: 'odendi',
        entryDate: '2026-04-05',
      }),
      baseEntry({
        id: 'e_after',
        entryType: 'satis_faturasi',
        companyId: 'c1',
        companyName: 'Kurum X',
        totalAmount: 2500,
        paidAmount: 0,
        paymentStatus: 'bekliyor',
        entryDate: '2026-05-02',
      }),
    ];

    const stmt = computeCompanyStatement('c1', 'Kurum X', entries, []);
    const aprilOnly = buildFilteredStatementBucket(stmt, 'TRY', '2026-04-01', '2026-04-30');

    expect(aprilOnly.hasPriorActivity).toBe(true);
    expect(aprilOnly.openingBalance).toBe(10000);
    expect(aprilOnly.lines).toHaveLength(1);
    expect(aprilOnly.totalDebit).toBe(0);
    expect(aprilOnly.totalCredit).toBe(4000);
    expect(aprilOnly.closingBalance).toBe(6000);
  });
});
