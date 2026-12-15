import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../lib/firebase', () => ({
  auth: { currentUser: null },
  db: {},
  firebaseTargetInfo: {
    projectId: 'lithe-nucleus-23rp2',
    firestoreDatabaseId: 'ai-studio-17820cb9-420d-46c8-b17e-0a2356d70331',
  },
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

import {
  buildCreateTenderPayload,
  buildTenderPricingSheetPayload,
  buildUpdateTenderPayload,
  TenderInput,
} from '../services/firestoreService';

const RULES_TEXT = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const TIME_RE = /^[0-9]{2}:[0-9]{2}$/;
const BOOTSTRAP_ADMIN_EMAIL = 'nitro888@gmail.com';

interface RuleSimContext {
  auth: {
    uid: string;
    token: {
      email?: string;
      email_verified?: boolean;
    };
  } | null;
  usersByUid: Record<
    string,
    {
      role: string;
      status: string;
      workspaceOwnerId: string;
      permissions?: Record<string, boolean>;
    }
  >;
  adminsByUid: Record<string, boolean>;
  tendersById: Record<string, Record<string, unknown>>;
  requestTimeMs: number;
}

function isValidIdRule(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && VALID_ID_RE.test(id);
}

function isValidOptionalDateRule(val: unknown): boolean {
  return typeof val === 'string' && val.length <= 10 && (val === '' || DATE_RE.test(val));
}

function isValidChecklistRule(c: unknown): boolean {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  const obj = c as Record<string, unknown>;
  const req = [
    'idariSartname',
    'teknikSartname',
    'teklifMektubu',
    'geciciTeminat',
    'imzaSirkuleri',
    'birimFiyat',
  ];
  const keys = Object.keys(obj);
  return (
    req.every((k) => keys.includes(k)) &&
    keys.every((k) => req.includes(k)) &&
    req.every((k) => typeof obj[k] === 'boolean')
  );
}

function makeAuthHelpers(ctx: RuleSimContext) {
  const isVerified = () =>
    Boolean(ctx.auth && ctx.auth.token.email_verified === true);
  const tokenEmail = () =>
    ctx.auth && typeof ctx.auth.token.email === 'string' ? ctx.auth.token.email : '';
  const isBootstrapAdmin = () =>
    isVerified() && tokenEmail().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
  const userRec = () => (ctx.auth ? ctx.usersByUid[ctx.auth.uid] : undefined);
  const hasUserRecord = () => isVerified() && Boolean(userRec());
  const hasActiveAdminUserRecord = () =>
    hasUserRecord() &&
    userRec()?.status === 'active' &&
    userRec()?.role === 'admin';
  const isAdmin = () =>
    isBootstrapAdmin() ||
    (isVerified() &&
      (hasActiveAdminUserRecord() ||
        (Boolean(ctx.adminsByUid[ctx.auth!.uid]) && !hasUserRecord())));
  const isActiveMemberOf = (workspaceOwnerId: string) =>
    isVerified() &&
    (isBootstrapAdmin() ||
      (isAdmin() && ctx.auth!.uid === workspaceOwnerId) ||
      (hasUserRecord() &&
        userRec()?.status === 'active' &&
        (userRec()?.workspaceOwnerId === workspaceOwnerId ||
          (userRec()?.workspaceOwnerId === '' && ctx.auth!.uid === workspaceOwnerId))));
  const isWorkspaceAdmin = (workspaceOwnerId: string) =>
    isBootstrapAdmin() ||
    (isAdmin() &&
      (ctx.auth!.uid === workspaceOwnerId ||
        (hasActiveAdminUserRecord() &&
          (userRec()?.workspaceOwnerId === workspaceOwnerId ||
            userRec()?.workspaceOwnerId === ''))));
  const hasWorkspacePermission = (workspaceOwnerId: string, permKey: string) =>
    isWorkspaceAdmin(workspaceOwnerId) ||
    (isActiveMemberOf(workspaceOwnerId) &&
      Boolean(userRec()?.permissions?.[permKey] === true));
  const hasPricingPermission = (workspaceOwnerId: string) =>
    isWorkspaceAdmin(workspaceOwnerId) ||
    (isActiveMemberOf(workspaceOwnerId) &&
      Boolean(userRec()?.permissions?.canManagePricing === true));
  const hasValidCreatorOnCreate = (data: Record<string, unknown>) =>
    typeof data.createdBy === 'string' &&
    data.createdBy === ctx.auth?.uid &&
    (!('createdByEmail' in data) ||
      (typeof data.createdByEmail === 'string' && data.createdByEmail.length <= 120)) &&
    (!('createdByName' in data) ||
      (typeof data.createdByName === 'string' && data.createdByName.length <= 100));
  const preservesCreatorOnUpdate = (
    inData: Record<string, unknown>,
    exData: Record<string, unknown>
  ) =>
    (!('createdBy' in exData) || inData.createdBy === exData.createdBy) &&
    (!('createdByEmail' in exData) || inData.createdByEmail === exData.createdByEmail) &&
    (!('createdByName' in exData) || inData.createdByName === exData.createdByName);
  const canReadTender = (tenderId: string) => {
    const t = ctx.tendersById[tenderId];
    if (!t) return false;
    return (
      isBootstrapAdmin() ||
      (typeof t.ownerId === 'string' &&
        (isWorkspaceAdmin(t.ownerId) || isActiveMemberOf(t.ownerId))) ||
      (hasUserRecord() &&
        userRec()?.status === 'active' &&
        Array.isArray(t.memberIds) &&
        t.memberIds.includes(ctx.auth!.uid))
    );
  };

  return {
    isVerified,
    isBootstrapAdmin,
    isActiveMemberOf,
    isWorkspaceAdmin,
    hasWorkspacePermission,
    hasPricingPermission,
    hasValidCreatorOnCreate,
    preservesCreatorOnUpdate,
    canReadTender,
  };
}

const TENDER_REQ = [
  'ownerId',
  'trackingCode',
  'ikn',
  'title',
  'authority',
  'tenderDate',
  'tenderTime',
  'location',
  'procurementType',
  'estimatedAmount',
  'bidBondAmount',
  'currency',
  'status',
  'notes',
  'checklist',
  'updatedAt',
];

const TENDER_ALLOWED = [
  ...TENDER_REQ,
  'winnerCompany',
  'winningPrice',
  'winningCurrency',
  'lossReason',
  'lossDetail',
  'resultDate',
  'memberIds',
  'createdBy',
  'createdByEmail',
  'createdByName',
  'createdAt',
];

function isValidTenderBaseRule(
  data: Record<string, unknown>,
  requireCreatedAt: boolean
): boolean {
  const keys = Object.keys(data);
  if (!TENDER_REQ.every((k) => keys.includes(k))) return false;
  if (!keys.every((k) => TENDER_ALLOWED.includes(k))) return false;
  if (requireCreatedAt && typeof data.createdAt !== 'number') return false;
  if (typeof data.updatedAt !== 'number') return false;
  if (!isValidIdRule(data.ownerId)) return false;
  if (typeof data.trackingCode !== 'string' || data.trackingCode.length < 1 || data.trackingCode.length > 32)
    return false;
  if (typeof data.ikn !== 'string' || data.ikn.length > 40) return false;
  if (typeof data.title !== 'string' || data.title.length < 1 || data.title.length > 200)
    return false;
  if (typeof data.authority !== 'string' || data.authority.length < 1 || data.authority.length > 160)
    return false;
  if (typeof data.tenderDate !== 'string' || !DATE_RE.test(data.tenderDate)) return false;
  if (typeof data.tenderTime !== 'string' || !TIME_RE.test(data.tenderTime)) return false;
  if (typeof data.location !== 'string' || data.location.length > 160) return false;
  if (
    typeof data.procurementType !== 'string' ||
    !['acik_ihale', 'belli_istekliler', 'pazarlik', 'dogrudan_temin'].includes(data.procurementType)
  )
    return false;
  if (typeof data.estimatedAmount !== 'number' || !Number.isFinite(data.estimatedAmount) || data.estimatedAmount < 0)
    return false;
  if (typeof data.bidBondAmount !== 'number' || !Number.isFinite(data.bidBondAmount) || data.bidBondAmount < 0)
    return false;
  if (typeof data.currency !== 'string' || !['TRY', 'USD', 'EUR'].includes(data.currency))
    return false;
  if (
    typeof data.status !== 'string' ||
    !['hazirlik', 'onay_bekliyor', 'teslim_edildi', 'kazanildi', 'kaybedildi', 'sonuclandi', 'iptal'].includes(
      data.status
    )
  )
    return false;
  if (typeof data.notes !== 'string' || data.notes.length > 2000) return false;
  if (!isValidChecklistRule(data.checklist)) return false;
  if ('winnerCompany' in data && (typeof data.winnerCompany !== 'string' || data.winnerCompany.length > 160))
    return false;
  if (
    'winningPrice' in data &&
    (typeof data.winningPrice !== 'number' || !Number.isFinite(data.winningPrice) || data.winningPrice < 0)
  )
    return false;
  if (
    'winningCurrency' in data &&
    (typeof data.winningCurrency !== 'string' || !['', 'TRY', 'USD', 'EUR'].includes(data.winningCurrency))
  )
    return false;
  if (
    'lossReason' in data &&
    (typeof data.lossReason !== 'string' ||
      ![
        '',
        'fiyat_yuksekligi',
        'teknik_yetersizlik',
        'evrak_teminat_eksikligi',
        'asiri_dusuk',
        'sure_teslimat',
        'diger',
      ].includes(data.lossReason))
  )
    return false;
  if ('lossDetail' in data && (typeof data.lossDetail !== 'string' || data.lossDetail.length > 1000))
    return false;
  if ('resultDate' in data && !isValidOptionalDateRule(data.resultDate)) return false;
  if ('memberIds' in data) {
    if (!Array.isArray(data.memberIds) || data.memberIds.length > 50) return false;
    for (let i = 0; i < Math.min(4, data.memberIds.length); i++) {
      const m = data.memberIds[i];
      if (typeof m !== 'string' || m.length < 1 || m.length > 128) return false;
    }
  }
  return true;
}

function evaluateTenderCreateRule(
  ctx: RuleSimContext,
  tenderId: string,
  incoming: Record<string, unknown>
): boolean {
  const h = makeAuthHelpers(ctx);
  if (!h.isVerified() || !isValidIdRule(tenderId)) return false;
  if (!isValidTenderBaseRule(incoming, true)) return false;
  if (!h.hasValidCreatorOnCreate(incoming)) return false;
  if (incoming.createdAt !== ctx.requestTimeMs || incoming.updatedAt !== ctx.requestTimeMs)
    return false;
  return h.hasWorkspacePermission(incoming.ownerId as string, 'canCreateTender');
}

function affectedKeys(
  inData: Record<string, unknown>,
  exData: Record<string, unknown>
): string[] {
  const keys = new Set([...Object.keys(inData), ...Object.keys(exData)]);
  const diff: string[] = [];
  for (const k of keys) {
    if (JSON.stringify(inData[k]) !== JSON.stringify(exData[k])) {
      diff.push(k);
    }
  }
  return diff;
}

const TENDER_EDITABLE_KEYS = [
  'trackingCode',
  'ikn',
  'title',
  'authority',
  'tenderDate',
  'tenderTime',
  'location',
  'procurementType',
  'estimatedAmount',
  'bidBondAmount',
  'currency',
  'status',
  'notes',
  'checklist',
  'winnerCompany',
  'winningPrice',
  'winningCurrency',
  'lossReason',
  'lossDetail',
  'resultDate',
  'memberIds',
  'updatedAt',
];

function evaluateTenderUpdateRule(
  ctx: RuleSimContext,
  tenderId: string,
  existing: Record<string, unknown>,
  patch: Record<string, unknown>
): boolean {
  const h = makeAuthHelpers(ctx);
  if (!h.isVerified() || !isValidIdRule(tenderId)) return false;
  const incoming = { ...existing, ...patch };
  if (incoming.ownerId !== existing.ownerId) return false;
  if ('createdAt' in existing && incoming.createdAt !== existing.createdAt) return false;
  if (!h.preservesCreatorOnUpdate(incoming, existing)) return false;
  if (incoming.updatedAt !== ctx.requestTimeMs) return false;
  if (!isValidTenderBaseRule(incoming, 'createdAt' in existing)) return false;
  const allowedByRole =
    h.isWorkspaceAdmin(existing.ownerId as string) ||
    (existing.status !== 'iptal' &&
      h.hasWorkspacePermission(existing.ownerId as string, 'canEditTender'));
  if (!allowedByRole) return false;
  const changed = affectedKeys(incoming, existing);
  return changed.every((k) => TENDER_EDITABLE_KEYS.includes(k));
}

const PRICING_REQ = [
  'ownerId',
  'tenderId',
  'tenderTrackingCode',
  'tenderTitle',
  'currency',
  'annualFinancingRate',
  'defaultDeliveryDays',
  'vatFinancingBasis',
  'notes',
  'items',
  'totalCost',
  'totalProfit',
  'totalDeliveryFinancing',
  'totalTaxes',
  'totalShipping',
  'totalVatFinancing',
  'totalBidNet',
  'totalVat',
  'totalBidGross',
  'updatedAt',
];

const PRICING_ALLOWED = [
  ...PRICING_REQ,
  'memberIds',
  'createdBy',
  'createdByEmail',
  'createdByName',
  'createdAt',
];

function isValidPricingSheetBaseRule(
  data: Record<string, unknown>,
  requireCreatedAt: boolean
): boolean {
  const keys = Object.keys(data);
  if (!PRICING_REQ.every((k) => keys.includes(k))) return false;
  if (!keys.every((k) => PRICING_ALLOWED.includes(k))) return false;
  if (requireCreatedAt && typeof data.createdAt !== 'number') return false;
  if (typeof data.updatedAt !== 'number') return false;
  if (!isValidIdRule(data.ownerId) || !isValidIdRule(data.tenderId)) return false;
  if (typeof data.tenderTrackingCode !== 'string' || data.tenderTrackingCode.length > 32)
    return false;
  if (typeof data.tenderTitle !== 'string' || data.tenderTitle.length < 1 || data.tenderTitle.length > 200)
    return false;
  if (typeof data.currency !== 'string' || !['TRY', 'USD', 'EUR'].includes(data.currency))
    return false;
  if (
    typeof data.annualFinancingRate !== 'number' ||
    data.annualFinancingRate < 0 ||
    data.annualFinancingRate > 500
  )
    return false;
  if (
    typeof data.defaultDeliveryDays !== 'number' ||
    data.defaultDeliveryDays < 0 ||
    data.defaultDeliveryDays > 3650
  )
    return false;
  if (
    typeof data.vatFinancingBasis !== 'string' ||
    !['maliyet', 'kdv_tutari'].includes(data.vatFinancingBasis)
  )
    return false;
  if (!Array.isArray(data.items) || data.items.length > 150) return false;
  const numericTotals = [
    'totalCost',
    'totalProfit',
    'totalDeliveryFinancing',
    'totalTaxes',
    'totalShipping',
    'totalVatFinancing',
    'totalBidNet',
    'totalVat',
    'totalBidGross',
  ];
  return numericTotals.every(
    (k) => typeof data[k] === 'number' && Number.isFinite(data[k] as number) && (data[k] as number) >= 0
  );
}

function evaluatePricingCreateRule(
  ctx: RuleSimContext,
  sheetId: string,
  incoming: Record<string, unknown>
): boolean {
  const h = makeAuthHelpers(ctx);
  if (!h.isVerified() || !isValidIdRule(sheetId)) return false;
  if (!isValidPricingSheetBaseRule(incoming, true)) return false;
  if (!h.hasValidCreatorOnCreate(incoming)) return false;
  if (!h.canReadTender(incoming.tenderId as string)) return false;
  if (incoming.createdAt !== ctx.requestTimeMs || incoming.updatedAt !== ctx.requestTimeMs)
    return false;
  return h.hasPricingPermission(incoming.ownerId as string);
}

function evaluatePricingUpdateRule(
  ctx: RuleSimContext,
  sheetId: string,
  existing: Record<string, unknown>,
  patch: Record<string, unknown>
): boolean {
  const h = makeAuthHelpers(ctx);
  if (!h.isVerified() || !isValidIdRule(sheetId)) return false;
  const incoming = { ...existing, ...patch };
  if (!isValidPricingSheetBaseRule(incoming, 'createdAt' in existing)) return false;
  if (incoming.ownerId !== existing.ownerId || incoming.tenderId !== existing.tenderId)
    return false;
  if ('createdAt' in existing && incoming.createdAt !== existing.createdAt) return false;
  if (!h.preservesCreatorOnUpdate(incoming, existing)) return false;
  if (incoming.updatedAt !== ctx.requestTimeMs) return false;
  if (
    !h.isWorkspaceAdmin(existing.ownerId as string) &&
    !h.hasPricingPermission(existing.ownerId as string)
  )
    return false;
  const editable = [
    'tenderTrackingCode',
    'tenderTitle',
    'currency',
    'annualFinancingRate',
    'defaultDeliveryDays',
    'vatFinancingBasis',
    'notes',
    'items',
    'totalCost',
    'totalProfit',
    'totalDeliveryFinancing',
    'totalTaxes',
    'totalShipping',
    'totalVatFinancing',
    'totalBidNet',
    'totalVat',
    'totalBidGross',
    'memberIds',
    'updatedAt',
  ];
  const changed = affectedKeys(incoming, existing);
  return changed.every((k) => editable.includes(k));
}

const SAMPLE_TENDER_INPUT: TenderInput = {
  trackingCode: '2026-001',
  ikn: '2026/123456',
  title: 'Merkez Depo Jeneratör Alımı',
  authority: 'Ankara Büyükşehir Belediyesi',
  tenderDate: '2026-12-20',
  tenderTime: '10:30',
  location: 'EKAP',
  procurementType: 'acik_ihale',
  estimatedAmount: 2500000,
  bidBondAmount: 75000,
  currency: 'TRY',
  status: 'hazirlik',
  notes: 'Test ihale kaydı',
  checklist: {
    idariSartname: true,
    teknikSartname: false,
    teklifMektubu: false,
    geciciTeminat: false,
    imzaSirkuleri: false,
    birimFiyat: false,
  },
};

describe('Firestore rules parity & tender/pricing permissions', () => {
  const adminUid = 'ckoKukTcE4UXABEk14fT8Eegtr53';
  const now = 1797180000000;

  it('allows bootstrap admin (nitro888@gmail.com) to create, update (even iptal), and create/update pricing sheet', () => {
    const ctx: RuleSimContext = {
      auth: {
        uid: adminUid,
        token: { email: 'nitro888@gmail.com', email_verified: true },
      },
      usersByUid: {},
      adminsByUid: {},
      tendersById: {},
      requestTimeMs: now,
    };

    const tenderPayload = {
      ...buildCreateTenderPayload({
        workspaceOwnerId: adminUid,
        currentUid: adminUid,
        input: SAMPLE_TENDER_INPUT,
        memberIds: [adminUid],
        actor: { uid: adminUid, email: 'nitro888@gmail.com', displayName: 'Admin' },
      }),
      createdAt: now,
      updatedAt: now,
    };

    expect(evaluateTenderCreateRule(ctx, 'ih_3320aeb2bb0e4885', tenderPayload)).toBe(true);
    ctx.tendersById['ih_3320aeb2bb0e4885'] = tenderPayload;

    const cancelledExisting = { ...tenderPayload, status: 'iptal' };
    const outcomePatch = {
      ...buildUpdateTenderPayload({ status: 'kazanildi', resultDate: '2026-12-21' }),
      updatedAt: now + 1000,
    };
    const updateCtx = { ...ctx, requestTimeMs: now + 1000 };
    expect(
      evaluateTenderUpdateRule(updateCtx, 'ih_3320aeb2bb0e4885', cancelledExisting, outcomePatch)
    ).toBe(true);

    const builtSheet = buildTenderPricingSheetPayload({
      workspaceOwnerId: adminUid,
      currentUid: adminUid,
      input: {
        tenderId: 'ih_3320aeb2bb0e4885',
        tenderTrackingCode: '2026-001',
        tenderTitle: 'Merkez Depo Jeneratör Alımı',
        currency: 'TRY',
        annualFinancingRate: 45,
        defaultDeliveryDays: 60,
        vatFinancingBasis: 'maliyet',
        notes: 'Fiyat çalışması',
        items: [
          {
            id: 'pi_1',
            productId: '',
            stockNumber: 'STK-1',
            partNumber: 'PN-1',
            materialName: '150 kVA Jeneratör',
            supplierCompany: 'ABC Güç',
            quantity: 2,
            unit: 'Adet',
            unitCost: 500000,
            profitRate: 15,
            deliveryDays: 60,
            financingRate: 7.4,
            taxRate: 2.5,
            shippingAmount: 5000,
            vatRate: 20,
            vatFinancing180Enabled: true,
            vatFinancingRate: 4.44,
            notes: '',
            costTotal: 0,
            profitAmount: 0,
            financingAmount: 0,
            taxAmount: 0,
            vatFinancingAmount: 0,
            netOfferTotal: 0,
            netOfferUnitPrice: 0,
            vatAmount: 0,
            grossOfferTotal: 0,
          },
        ],
      },
      actor: { uid: adminUid, email: 'nitro888@gmail.com', displayName: 'Admin' },
    });

    const sheetCreate = {
      ...builtSheet.createPayloadBase,
      createdAt: now + 2000,
      updatedAt: now + 2000,
    };
    expect(
      evaluatePricingCreateRule(
        { ...ctx, requestTimeMs: now + 2000 },
        builtSheet.sheetId,
        sheetCreate
      )
    ).toBe(true);

    // Also supports legacy sheet missing createdAt
    const legacySheet = { ...builtSheet.createPayloadBase, updatedAt: now };
    expect(
      evaluatePricingUpdateRule(
        { ...ctx, requestTimeMs: now + 3000 },
        builtSheet.sheetId,
        legacySheet,
        { ...builtSheet.updatePayloadBase, updatedAt: now + 3000 }
      )
    ).toBe(true);
  });

  it('sanitizes malformed tender dates, partial checklists, and infinite pricing values', () => {
    const payload = buildCreateTenderPayload({
      workspaceOwnerId: '',
      currentUid: adminUid,
      input: {
        ...SAMPLE_TENDER_INPUT,
        tenderDate: 'not-a-date',
        tenderTime: '9:5',
        resultDate: 'bad',
        estimatedAmount: Number.POSITIVE_INFINITY,
        checklist: { idariSartname: true } as TenderInput['checklist'],
      },
      actor: { uid: adminUid, email: 'NITRO888@GMAIL.COM', displayName: 'Admin' },
    });

    expect(payload.ownerId).toBe(adminUid);
    expect(DATE_RE.test(payload.tenderDate)).toBe(true);
    expect(payload.tenderTime).toBe('09:05');
    expect(payload.resultDate).toBe('');
    expect(payload.estimatedAmount).toBe(0);
    expect(payload.createdByEmail).toBe('nitro888@gmail.com');
    expect(isValidChecklistRule(payload.checklist)).toBe(true);
  });

  it('enforces team member pricing and iptal restrictions while allowing invited workspace admins', () => {
    const invitedAdminUid = 'adm_invited_1';
    const memberUid = 'usr_ihale_1';
    const baseCtx: RuleSimContext = {
      auth: { uid: memberUid, token: { email: 'user@firma.com', email_verified: true } },
      usersByUid: {
        [invitedAdminUid]: {
          role: 'admin',
          status: 'active',
          workspaceOwnerId: adminUid,
        },
        [memberUid]: {
          role: 'ihale_sorumlusu',
          status: 'active',
          workspaceOwnerId: adminUid,
          permissions: {
            canCreateTender: true,
            canEditTender: true,
            canManagePricing: false,
          },
        },
      },
      adminsByUid: { [invitedAdminUid]: true },
      tendersById: {},
      requestTimeMs: now,
    };

    const memberTender = {
      ...buildCreateTenderPayload({
        workspaceOwnerId: adminUid,
        currentUid: memberUid,
        input: SAMPLE_TENDER_INPUT,
        actor: { uid: memberUid, email: 'user@firma.com', displayName: 'Uzman' },
      }),
      createdAt: now,
      updatedAt: now,
    };

    expect(evaluateTenderCreateRule(baseCtx, 'ih_mem1', memberTender)).toBe(true);
    baseCtx.tendersById['ih_mem1'] = memberTender;

    // Non-admin cannot edit iptal tender
    expect(
      evaluateTenderUpdateRule(
        { ...baseCtx, requestTimeMs: now + 10 },
        'ih_mem1',
        { ...memberTender, status: 'iptal' },
        { notes: 'deneme', updatedAt: now + 10 }
      )
    ).toBe(false);

    // Non-admin without canManagePricing cannot create pricing sheet
    const sheetBuilt = buildTenderPricingSheetPayload({
      workspaceOwnerId: adminUid,
      currentUid: memberUid,
      input: {
        tenderId: 'ih_mem1',
        tenderTrackingCode: '2026-001',
        tenderTitle: 'Merkez Depo',
        currency: 'TRY',
        annualFinancingRate: 40,
        defaultDeliveryDays: 30,
        vatFinancingBasis: 'maliyet',
        notes: '',
        items: [],
      },
      actor: { uid: memberUid, email: 'user@firma.com', displayName: 'Uzman' },
    });
    expect(
      evaluatePricingCreateRule(baseCtx, sheetBuilt.sheetId, {
        ...sheetBuilt.createPayloadBase,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Granting canManagePricing allows pricing create & update
    baseCtx.usersByUid[memberUid].permissions!.canManagePricing = true;
    expect(
      evaluatePricingCreateRule(baseCtx, sheetBuilt.sheetId, {
        ...sheetBuilt.createPayloadBase,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Invited admin can update pricing sheet and iptal tender
    const adminCtx: RuleSimContext = {
      ...baseCtx,
      auth: { uid: invitedAdminUid, token: { email: 'admin2@firma.com', email_verified: true } },
      requestTimeMs: now + 20,
    };
    expect(
      evaluateTenderUpdateRule(
        adminCtx,
        'ih_mem1',
        { ...memberTender, status: 'iptal' },
        { status: 'hazirlik', updatedAt: now + 20 }
      )
    ).toBe(true);
    expect(
      evaluatePricingUpdateRule(
        adminCtx,
        sheetBuilt.sheetId,
        { ...sheetBuilt.createPayloadBase, createdAt: now, updatedAt: now },
        { ...sheetBuilt.updatePayloadBase, notes: 'Admin düzenledi', updatedAt: now + 20 }
      )
    ).toBe(true);

    // Unverified user denied
    const unverifiedCtx: RuleSimContext = {
      ...baseCtx,
      auth: { uid: adminUid, token: { email: 'nitro888@gmail.com', email_verified: false } },
    };
    expect(evaluateTenderCreateRule(unverifiedCtx, 'ih_unv', memberTender)).toBe(false);
  });

  it('keeps firestore.rules hardened with null-resource get guards and consistent bootstrap list access', () => {
    expect(RULES_TEXT).toContain(
      "resource != null && 'ownerId' in existing() && isWorkspaceAdmin(existing().ownerId)"
    );
    expect(RULES_TEXT).toContain('function isValidTenderPricingSheetBase(data, requireCreatedAt)');
    expect(RULES_TEXT).toContain('function hasWorkspacePermissionFromUserDoc(workspaceOwnerId, permKey)');
    expect(RULES_TEXT).toContain('function canCreateTenderInWorkspace(workspaceOwnerId)');
    expect(RULES_TEXT).toContain('function canEditTenderInWorkspace(workspaceOwnerId, currentStatus)');
    expect(RULES_TEXT).toContain('function canReadTenderData(t)');
    expect(RULES_TEXT).not.toMatch(/\.get\(/);
    expect(RULES_TEXT).toContain(
      'allow get: if isVerified() && isValidId(tenderId) && (resource == null || isAdminOfExisting()'
    );
    expect(RULES_TEXT).toContain(
      'allow get: if isVerified() && isValidId(sheetId) && (resource == null || isAdminOfExisting()'
    );
  });

  it('allows ihale_sorumlusu with workspaceOwnerId or empty workspaceOwnerId fallback to create tenders', () => {
    const ihaleUid = '5Dt5Jclt7tZ4cKq1t7YPoGECMMt1';
    const ctx: RuleSimContext = {
      auth: {
        uid: ihaleUid,
        token: { email: 'ncakicier.nc@gmail.com', email_verified: true },
      },
      usersByUid: {
        [ihaleUid]: {
          role: 'ihale_sorumlusu',
          status: 'active',
          workspaceOwnerId: adminUid,
          permissions: {
            canCreateTender: true,
            canEditTender: true,
            canDeleteTender: false,
            canManageVault: true,
            canManageProducts: true,
            canAnalyzeDocuments: true,
            canManageSettings: false,
            canManageAccounting: true,
            canViewProjects: false,
            canManageQuotes: true,
            canManagePricing: false,
          },
        },
      },
      adminsByUid: {},
      tendersById: {},
      requestTimeMs: now,
    };

    const tenderPayload = {
      ...buildCreateTenderPayload({
        workspaceOwnerId: adminUid,
        currentUid: ihaleUid,
        input: SAMPLE_TENDER_INPUT,
        memberIds: [adminUid, ihaleUid],
        actor: {
          uid: ihaleUid,
          email: 'ncakicier.nc@gmail.com',
          displayName: 'İhale Sorumlusu',
        },
      }),
      createdAt: now,
      updatedAt: now,
    };
    expect(evaluateTenderCreateRule(ctx, 'ih_57c12af09d1f4507', tenderPayload)).toBe(true);

    // Self-owned active workspace fallback when workspaceOwnerId == ''
    const selfCtx: RuleSimContext = {
      ...ctx,
      usersByUid: {
        [ihaleUid]: {
          ...ctx.usersByUid[ihaleUid],
          workspaceOwnerId: '',
        },
      },
    };
    const selfPayload = {
      ...buildCreateTenderPayload({
        workspaceOwnerId: ihaleUid,
        currentUid: ihaleUid,
        input: SAMPLE_TENDER_INPUT,
        memberIds: [ihaleUid],
        actor: {
          uid: ihaleUid,
          email: 'ncakicier.nc@gmail.com',
          displayName: 'İhale Sorumlusu',
        },
      }),
      createdAt: now,
      updatedAt: now,
    };
    expect(evaluateTenderCreateRule(selfCtx, 'ih_57c12af09d1f4508', selfPayload)).toBe(true);

    // Suspended or missing canCreateTender permission must be rejected
    const deniedCtx: RuleSimContext = {
      ...ctx,
      usersByUid: {
        [ihaleUid]: {
          ...ctx.usersByUid[ihaleUid],
          permissions: { ...ctx.usersByUid[ihaleUid].permissions, canCreateTender: false },
        },
      },
    };
    expect(evaluateTenderCreateRule(deniedCtx, 'ih_57c12af09d1f4509', tenderPayload)).toBe(false);
  });

  it('coerces string/null numeric & optional fields, cleans memberIds, and enforces multi-index isValidMemberIdsList in rules', () => {
    expect(RULES_TEXT).toContain(
      '(list.size() <= 1 || (list[1] is string && list[1].size() >= 1 && list[1].size() <= 128))'
    );
    expect(RULES_TEXT).toContain(
      '(list.size() <= 3 || (list[3] is string && list[3].size() >= 1 && list[3].size() <= 128))'
    );

    const dirtyInput = {
      ...SAMPLE_TENDER_INPUT,
      estimatedAmount: '1000' as unknown as number,
      bidBondAmount: '250,5' as unknown as number,
      winningPrice: null as unknown as number,
      winnerCompany: null as unknown as string,
      winningCurrency: null as unknown as TenderInput['winningCurrency'],
      lossReason: undefined,
      lossDetail: null as unknown as string,
      resultDate: null as unknown as string,
    };

    const payload = buildCreateTenderPayload({
      workspaceOwnerId: adminUid,
      currentUid: '5Dt5Jclt7tZ4cKq1t7YPoGECMMt1',
      input: dirtyInput,
      memberIds: [
        adminUid,
        '5Dt5Jclt7tZ4cKq1t7YPoGECMMt1',
        null as unknown as string,
        '',
        '  usr_valid_3  ',
        'bad/id',
        123 as unknown as string,
        'usr_valid_4',
      ],
      actor: {
        uid: '5Dt5Jclt7tZ4cKq1t7YPoGECMMt1',
        email: 'ncakicier.nc@gmail.com',
        displayName: 'İhale Sorumlusu',
      },
    });

    expect(typeof payload.estimatedAmount).toBe('number');
    expect(payload.estimatedAmount).toBe(1000);
    expect(typeof payload.bidBondAmount).toBe('number');
    expect(payload.bidBondAmount).toBe(250.5);
    expect(typeof payload.winningPrice).toBe('number');
    expect(payload.winningPrice).toBe(0);
    expect(payload.winnerCompany).toBe('');
    expect(payload.winningCurrency).toBe('');
    expect(payload.lossReason).toBe('');
    expect(payload.lossDetail).toBe('');
    expect(payload.resultDate).toBe('');
    expect(payload.memberIds).toEqual([
      adminUid,
      '5Dt5Jclt7tZ4cKq1t7YPoGECMMt1',
      'usr_valid_3',
      'usr_valid_4',
    ]);
    expect('createdAt' in payload).toBe(false);
    expect('updatedAt' in payload).toBe(false);

    const ctx: RuleSimContext = {
      auth: {
        uid: '5Dt5Jclt7tZ4cKq1t7YPoGECMMt1',
        token: { email: 'ncakicier.nc@gmail.com', email_verified: true },
      },
      usersByUid: {
        '5Dt5Jclt7tZ4cKq1t7YPoGECMMt1': {
          role: 'ihale_sorumlusu',
          status: 'active',
          workspaceOwnerId: adminUid,
          permissions: { canCreateTender: true },
        },
      },
      adminsByUid: {},
      tendersById: {},
      requestTimeMs: now,
    };

    expect(
      evaluateTenderCreateRule(ctx, 'ih_6a37189d311748a8', {
        ...payload,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Invalid non-string element at memberIds[2] must fail
    expect(
      evaluateTenderCreateRule(ctx, 'ih_6a37189d311748a9', {
        ...payload,
        memberIds: [adminUid, '5Dt5Jclt7tZ4cKq1t7YPoGECMMt1', null, 'usr_valid_4'],
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);
  });
});
