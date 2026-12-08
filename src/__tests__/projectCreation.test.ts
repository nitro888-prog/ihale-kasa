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
  buildCreateProjectPayload,
  buildMemberIds,
  buildReassignProjectManagersPayload,
  buildUpdateProjectPayload,
  normalizeProjectManagers,
  ProjectInput,
} from '../services/firestoreService';
import { getProjectManagers } from '../types/tender';

const RULES_TEXT = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const BOOTSTRAP_ADMIN_EMAIL = 'nitro888@gmail.com';

const PROJECT_REQUIRED_KEYS = [
  'ownerId',
  'projectCode',
  'tenderId',
  'tenderTrackingCode',
  'title',
  'authority',
  'contractAmount',
  'currency',
  'startDate',
  'endDate',
  'status',
  'managerUid',
  'managerEmail',
  'managerName',
  'notes',
  'createdAt',
  'updatedAt',
] as const;

const PROJECT_ALLOWED_KEYS = [
  'ownerId',
  'projectCode',
  'tenderId',
  'tenderTrackingCode',
  'quoteId',
  'quoteNumber',
  'title',
  'authority',
  'contractAmount',
  'currency',
  'startDate',
  'endDate',
  'status',
  'managerUid',
  'managerEmail',
  'managerName',
  'managerUids',
  'managers',
  'notes',
  'memberIds',
  'createdBy',
  'createdByEmail',
  'createdByName',
  'createdAt',
  'updatedAt',
] as const;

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
  tendersById: Record<
    string,
    {
      ownerId: string;
      memberIds?: string[];
    }
  >;
  requestTimeMs: number;
}

function isValidIdRule(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && VALID_ID_RE.test(id);
}

function isValidOptionalDateRule(val: unknown): boolean {
  return typeof val === 'string' && val.length <= 10 && (val === '' || DATE_RE.test(val));
}

function isValidProjectManagerFieldsRule(data: Record<string, unknown>): boolean {
  if (typeof data.managerUid !== 'string' || data.managerUid.length < 1 || data.managerUid.length > 128) {
    return false;
  }
  if ('managerEmail' in data && (typeof data.managerEmail !== 'string' || data.managerEmail.length > 200)) {
    return false;
  }
  if (
    'managerName' in data &&
    (typeof data.managerName !== 'string' || data.managerName.length < 1 || data.managerName.length > 200)
  ) {
    return false;
  }
  if ('managerUids' in data) {
    if (!Array.isArray(data.managerUids) || data.managerUids.length < 1 || data.managerUids.length > 50) {
      return false;
    }
    if (!data.managerUids.includes(data.managerUid)) return false;
  }
  if ('managers' in data) {
    if (!Array.isArray(data.managers) || data.managers.length < 1 || data.managers.length > 50) {
      return false;
    }
  }
  if ('memberIds' in data) {
    if (!Array.isArray(data.memberIds) || data.memberIds.length > 100) return false;
  }
  return true;
}

function isValidProjectRule(data: Record<string, unknown>): boolean {
  const keys = Object.keys(data);
  if (!PROJECT_REQUIRED_KEYS.every((k) => keys.includes(k))) return false;
  if (!keys.every((k) => (PROJECT_ALLOWED_KEYS as readonly string[]).includes(k))) return false;

  if (!isValidIdRule(data.ownerId)) return false;
  if (typeof data.projectCode !== 'string' || data.projectCode.length < 1 || data.projectCode.length > 64) {
    return false;
  }
  if ('tenderId' in data && (typeof data.tenderId !== 'string' || data.tenderId.length > 128)) {
    return false;
  }
  if ('tenderTrackingCode' in data && (typeof data.tenderTrackingCode !== 'string' || data.tenderTrackingCode.length > 64)) {
    return false;
  }
  if ('quoteId' in data && (typeof data.quoteId !== 'string' || data.quoteId.length > 128)) {
    return false;
  }
  if ('quoteNumber' in data && (typeof data.quoteNumber !== 'string' || data.quoteNumber.length > 64)) {
    return false;
  }
  if (typeof data.title !== 'string' || data.title.length < 1 || data.title.length > 240) return false;
  if (typeof data.authority !== 'string' || data.authority.length < 1 || data.authority.length > 200) return false;
  if (typeof data.contractAmount !== 'number' || data.contractAmount < 0) return false;
  if (typeof data.currency !== 'string' || !['TRY', 'USD', 'EUR'].includes(data.currency)) {
    return false;
  }
  if (typeof data.startDate !== 'string' || data.startDate.length < 1 || data.startDate.length > 20) {
    return false;
  }
  if ('endDate' in data && (typeof data.endDate !== 'string' || data.endDate.length > 20)) return false;
  if (
    typeof data.status !== 'string' ||
    !['planlama', 'aktif', 'askida', 'tamamlandi', 'iptal'].includes(data.status)
  ) {
    return false;
  }
  if (!isValidProjectManagerFieldsRule(data)) return false;
  if ('notes' in data && (typeof data.notes !== 'string' || data.notes.length > 4000)) return false;
  if ('createdAt' in data && typeof data.createdAt !== 'number') return false;
  if (typeof data.updatedAt !== 'number') return false;
  return true;
}

function evaluateProjectCreateRule(
  ctx: RuleSimContext,
  projectId: string,
  incoming: Record<string, unknown>
): boolean {
  if (!ctx.auth || ctx.auth.token.email_verified !== true) return false;
  if (!isValidIdRule(projectId)) return false;
  if (!isValidProjectRule(incoming)) return false;

  // hasValidCreatorOnCreate
  const tokenEmail = typeof ctx.auth.token.email === 'string' ? ctx.auth.token.email : '';
  if (
    typeof incoming.createdBy !== 'string' ||
    typeof incoming.createdByEmail !== 'string' ||
    typeof incoming.createdByName !== 'string' ||
    incoming.createdBy !== ctx.auth.uid ||
    !tokenEmail ||
    incoming.createdByEmail.toLowerCase() !== tokenEmail.toLowerCase()
  ) {
    return false;
  }

  const userRec = ctx.usersByUid[ctx.auth.uid];
  const isBootstrap = tokenEmail.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
  const hasActiveAdmin =
    Boolean(userRec) && userRec.status === 'active' && userRec.role === 'admin';
  const isAdmin =
    isBootstrap ||
    hasActiveAdmin ||
    (Boolean(ctx.adminsByUid[ctx.auth.uid]) && !userRec);

  const isWorkspaceAdmin = (workspaceOwnerId: string) =>
    isBootstrap ||
    (isAdmin &&
      (ctx.auth!.uid === workspaceOwnerId ||
        (hasActiveAdmin && userRec?.workspaceOwnerId === workspaceOwnerId)));

  const isActiveMemberOf = (workspaceOwnerId: string) =>
    (isBootstrap && ctx.auth!.uid === workspaceOwnerId) ||
    (Boolean(userRec) &&
      userRec.status === 'active' &&
      (userRec.workspaceOwnerId === workspaceOwnerId ||
        (userRec.workspaceOwnerId === '' && ctx.auth!.uid === workspaceOwnerId)));

  const hasProjectsViewPermission = (workspaceOwnerId: string) =>
    isWorkspaceAdmin(workspaceOwnerId) ||
    (isActiveMemberOf(workspaceOwnerId) &&
      Boolean(userRec?.permissions?.canViewProjects === true));

  const isProjectDocManager =
    incoming.managerUid === ctx.auth.uid ||
    (Array.isArray(incoming.managerUids) &&
      incoming.managerUids.length <= 20 &&
      incoming.managerUids.includes(ctx.auth.uid));

  const tenderId = String(incoming.tenderId || '');
  if (tenderId !== '') {
    const tender = ctx.tendersById[tenderId];
    if (!tender) return false;
    const canReadTender =
      isBootstrap ||
      isWorkspaceAdmin(tender.ownerId) ||
      isActiveMemberOf(tender.ownerId) ||
      (Boolean(userRec) &&
        userRec.status === 'active' &&
        Array.isArray(tender.memberIds) &&
        tender.memberIds.length <= 50 &&
        tender.memberIds.includes(ctx.auth.uid));
    if (!canReadTender) return false;
  }

  if (incoming.createdAt !== ctx.requestTimeMs || incoming.updatedAt !== ctx.requestTimeMs) {
    return false;
  }

  const ownerId = String(incoming.ownerId);
  return (
    isWorkspaceAdmin(ownerId) ||
    (hasProjectsViewPermission(ownerId) && isProjectDocManager)
  );
}

function makeBaseInput(overrides: Partial<ProjectInput> = {}): ProjectInput {
  return {
    projectCode: 'PRJ-2026-01',
    tenderId: 'ih_1e7ca9e1acdb45f1',
    tenderTrackingCode: 'IH-2026-001',
    quoteId: '',
    quoteNumber: '',
    title: 'Hastane Ekipman Tedariği',
    authority: 'İl Sağlık Müdürlüğü',
    contractAmount: 1250000,
    currency: 'TRY',
    startDate: '2026-05-01',
    endDate: '2026-12-31',
    status: 'aktif',
    managerUid: 'ckoKukTcE4UXABEk14fT8Eegtr53',
    managerEmail: 'nitro888@gmail.com',
    managerName: 'Yönetici 1',
    managerUids: ['ckoKukTcE4UXABEk14fT8Eegtr53'],
    managers: [
      {
        uid: 'ckoKukTcE4UXABEk14fT8Eegtr53',
        email: 'nitro888@gmail.com',
        displayName: 'Yönetici 1',
      },
    ],
    notes: 'Sözleşme imzalandı',
    ...overrides,
  };
}

describe('İhaleKasa project creation & multi-authorization payloads', () => {
  it('builds a valid single-manager project payload matching Firestore Rules', () => {
    const ownerUid = 'ckoKukTcE4UXABEk14fT8Eegtr53';
    const payload = buildCreateProjectPayload({
      workspaceOwnerId: ownerUid,
      currentUid: ownerUid,
      input: makeBaseInput(),
      memberIds: [ownerUid],
      actor: {
        uid: ownerUid,
        email: 'nitro888@gmail.com',
        displayName: 'Yönetici 1',
      },
    });

    expect(payload.ownerId).toBe(ownerUid);
    expect(payload.createdBy).toBe(ownerUid);
    expect(payload.createdByEmail).toBe('nitro888@gmail.com');
    expect(payload.managerUids).toEqual([ownerUid]);
    expect(payload.managers).toHaveLength(1);
    expect(payload.memberIds).toEqual([ownerUid]);

    const ts = Date.now();
    const allowed = evaluateProjectCreateRule(
      {
        auth: {
          uid: ownerUid,
          token: { email: 'nitro888@gmail.com', email_verified: true },
        },
        usersByUid: {
          [ownerUid]: {
            role: 'admin',
            status: 'active',
            workspaceOwnerId: ownerUid,
            permissions: { canViewProjects: true },
          },
        },
        adminsByUid: { [ownerUid]: true },
        tendersById: {
          ih_1e7ca9e1acdb45f1: { ownerId: ownerUid, memberIds: [ownerUid] },
        },
        requestTimeMs: ts,
      },
      'prj_single12345678',
      { ...payload, createdAt: ts, updatedAt: ts }
    );
    expect(allowed).toBe(true);
  });

  it('preserves multiple managers (2+ and up to 20) in managerUids, managers, and memberIds', () => {
    const ownerUid = 'ckoKukTcE4UXABEk14fT8Eegtr53';
    const mgr2Uid = 'manager_uid_002';
    const mgr3Uid = 'manager_uid_003';
    const payload = buildCreateProjectPayload({
      workspaceOwnerId: ownerUid,
      currentUid: ownerUid,
      input: makeBaseInput({
        managerUid: ownerUid,
        managerUids: [ownerUid, mgr2Uid, mgr3Uid],
        managers: [
          { uid: ownerUid, email: 'nitro888@gmail.com', displayName: 'Yönetici 1' },
          { uid: mgr2Uid, email: 'mgr2@firma.com', displayName: 'Ayşe Demir' },
          { uid: mgr3Uid, email: 'mgr3@firma.com', displayName: 'Mehmet Kaya' },
        ],
      }),
      memberIds: [ownerUid, 'member_uid_004'],
      actor: {
        uid: ownerUid,
        email: 'nitro888@gmail.com',
        displayName: 'Yönetici 1',
      },
    });

    expect(payload.managerUids).toEqual([ownerUid, mgr2Uid, mgr3Uid]);
    expect(payload.managers).toHaveLength(3);
    expect(payload.memberIds).toEqual(
      expect.arrayContaining([ownerUid, mgr2Uid, mgr3Uid, 'member_uid_004'])
    );
    expect(payload.managerName.length).toBeLessThanOrEqual(100);

    // Also test 20 managers (max rule limit)
    const twentyManagers = Array.from({ length: 20 }, (_, i) => ({
      uid: `mgr_${String(i + 1).padStart(2, '0')}`,
      email: `mgr${i + 1}@firma.com`,
      displayName: `Yönetici ${i + 1}`,
    }));
    const normalized20 = normalizeProjectManagers(twentyManagers);
    expect(normalized20.managerUids).toHaveLength(20);
    expect(normalized20.managers).toHaveLength(20);
    expect(normalized20.managerName.length).toBeLessThanOrEqual(100);
    expect(normalized20.managerName).toContain('+');
  });

  it('deduplicates memberIds when managers also appear in activeMemberIds', () => {
    const ownerUid = 'ckoKukTcE4UXABEk14fT8Eegtr53';
    const mgr2Uid = 'mgr_shared_uid_2';
    const member3Uid = 'member_uid_3';

    const payload = buildCreateProjectPayload({
      workspaceOwnerId: ownerUid,
      currentUid: mgr2Uid,
      input: makeBaseInput({
        managerUid: ownerUid,
        managerUids: [ownerUid, mgr2Uid],
        managers: [
          { uid: ownerUid, email: 'nitro888@gmail.com', displayName: 'Yönetici 1' },
          { uid: mgr2Uid, email: 'mgr2@firma.com', displayName: 'İkinci Yönetici' },
        ],
      }),
      memberIds: [ownerUid, mgr2Uid, member3Uid, member3Uid],
      actor: {
        uid: mgr2Uid,
        email: 'mgr2@firma.com',
        displayName: 'İkinci Yönetici',
      },
    });

    expect(payload.memberIds).toHaveLength(3);
    expect(new Set(payload.memberIds).size).toBe(3);
    expect(payload.memberIds).toEqual(expect.arrayContaining([ownerUid, mgr2Uid, member3Uid]));

    const ts = Date.now();
    // Non-admin assigned manager with canViewProjects permission can create project
    const allowed = evaluateProjectCreateRule(
      {
        auth: {
          uid: mgr2Uid,
          token: { email: 'mgr2@firma.com', email_verified: true },
        },
        usersByUid: {
          [mgr2Uid]: {
            role: 'ihale_sorumlusu',
            status: 'active',
            workspaceOwnerId: ownerUid,
            permissions: { canViewProjects: true },
          },
        },
        adminsByUid: {},
        tendersById: {
          ih_1e7ca9e1acdb45f1: { ownerId: ownerUid, memberIds: [ownerUid, mgr2Uid] },
        },
        requestTimeMs: ts,
      },
      'prj_multi12345678',
      { ...payload, createdAt: ts, updatedAt: ts }
    );
    expect(allowed).toBe(true);
  });

  it('preserves multi-member and multi-manager UIDs during project update payloads', () => {
    const ownerUid = 'ckoKukTcE4UXABEk14fT8Eegtr53';
    const existingMemberIds = [ownerUid, 'legacy_member_1', 'mgr_2'];
    const activeMemberIds = [ownerUid, 'new_member_2'];

    const updatePayload = buildUpdateProjectPayload(
      {
        projectCode: 'PRJ-2026-01',
        tenderId: 'ih_1e7ca9e1acdb45f1',
        tenderTrackingCode: 'IH-2026-001',
        quoteId: '',
        quoteNumber: '',
        title: 'Güncellenmiş Proje Başlığı',
        authority: 'İl Sağlık Müdürlüğü',
        contractAmount: 1500000,
        currency: 'TRY',
        startDate: '2026-05-01',
        endDate: '2026-12-31',
        status: 'aktif',
        notes: 'Revize edildi',
      },
      {
        workspaceOwnerId: ownerUid,
        currentUid: 'mgr_2',
        preservedMemberIds: [...existingMemberIds, ...activeMemberIds],
        managerUids: [ownerUid, 'mgr_2', 'mgr_3'],
      }
    );

    expect(updatePayload.memberIds).toEqual(
      expect.arrayContaining([ownerUid, 'legacy_member_1', 'mgr_2', 'new_member_2', 'mgr_3'])
    );
    expect(new Set(updatePayload.memberIds as string[]).size).toBe(5);
  });

  it('throws on invalid currentUid, invalid ownerId, or empty manager selection', () => {
    expect(() =>
      buildCreateProjectPayload({
        workspaceOwnerId: 'owner_1',
        currentUid: '',
        input: makeBaseInput(),
        actor: { uid: '', email: 'a@b.com', displayName: 'A' },
      })
    ).toThrow();

    expect(() =>
      buildCreateProjectPayload({
        workspaceOwnerId: 'invalid/owner',
        currentUid: 'owner_1',
        input: makeBaseInput(),
        actor: { uid: 'owner_1', email: 'a@b.com', displayName: 'A' },
      })
    ).toThrow();

    expect(() =>
      normalizeProjectManagers([], { uid: '', email: '', displayName: '' })
    ).toThrow();

    expect(
      buildMemberIds('owner_1', ['bad/id', 'valid_2', 'valid_2'], 'actor_1')
    ).toEqual(['owner_1', 'actor_1', 'valid_2']);
  });

  it('getProjectManagers extracts all multi-manager entries cleanly', () => {
    const list = getProjectManagers({
      managerUid: 'u1',
      managerEmail: 'u1@test.com',
      managerName: 'U1, U2',
      managerUids: ['u1', 'u2'],
      managers: [
        { uid: 'u1', email: 'u1@test.com', displayName: 'U1' },
        { uid: 'u2', email: 'u2@test.com', displayName: 'U2' },
        { uid: 'u2', email: 'u2@test.com', displayName: 'Duplicate U2' },
      ],
    });
    expect(list).toHaveLength(2);
    expect(list.map((m) => m.uid)).toEqual(['u1', 'u2']);
  });
});

describe('firestore.rules project rules verification & parity', () => {
  it('contains redesigned multi-manager validators and fast-path update rules in firestore.rules', () => {
    expect(RULES_TEXT).toContain('function isValidProjectManagerFields(data)');
    expect(RULES_TEXT).toContain('data.managerUids.size() <= 50');
    expect(RULES_TEXT).toContain('data.managers.size() <= 50');
    expect(RULES_TEXT).toContain('data.memberIds.size() <= 100');
    expect(RULES_TEXT).toContain('function canCreateProject(projectData)');
    expect(RULES_TEXT).toContain('&& canCreateProject(incoming());');
    expect(RULES_TEXT).toContain('&& isValidProjectManagerFields(incoming())');
  });

  it('rejects missing managerUid or managerUid missing from managerUids in project rules', () => {
    const ownerUid = 'ckoKukTcE4UXABEk14fT8Eegtr53';
    const ts = Date.now();
    const base = buildCreateProjectPayload({
      workspaceOwnerId: ownerUid,
      currentUid: ownerUid,
      input: makeBaseInput(),
      memberIds: [ownerUid, 'valid_member_2'],
      actor: { uid: ownerUid, email: 'nitro888@gmail.com', displayName: 'Yönetici 1' },
    });
    const ctx: RuleSimContext = {
      auth: { uid: ownerUid, token: { email: 'nitro888@gmail.com', email_verified: true } },
      usersByUid: {
        [ownerUid]: {
          role: 'admin',
          status: 'active',
          workspaceOwnerId: ownerUid,
          permissions: { canViewProjects: true },
        },
      },
      adminsByUid: { [ownerUid]: true },
      tendersById: {
        ih_1e7ca9e1acdb45f1: { ownerId: ownerUid, memberIds: [ownerUid] },
      },
      requestTimeMs: ts,
    };

    // managerUid not present in managerUids must fail
    expect(
      evaluateProjectCreateRule(ctx, 'prj_bad_mgr_uid_1', {
        ...base,
        managerUids: ['other_uid_only'],
        createdAt: ts,
        updatedAt: ts,
      })
    ).toBe(false);

    // Empty managerUids list must fail
    expect(
      evaluateProjectCreateRule(ctx, 'prj_bad_mgr_empty', {
        ...base,
        managerUids: [],
        createdAt: ts,
        updatedAt: ts,
      })
    ).toBe(false);

    // Over-limit managerUids (>50) must fail
    expect(
      evaluateProjectCreateRule(ctx, 'prj_bad_mgr_limit', {
        ...base,
        managerUids: [ownerUid, ...Array.from({ length: 50 }, (_, i) => `u_${i}`)],
        createdAt: ts,
        updatedAt: ts,
      })
    ).toBe(false);
  });

  it('denies cross-workspace writes and unverified users', () => {
    const attackerUid = 'attacker_uid_999';
    const victimOwnerUid = 'victim_owner_111';
    const ts = Date.now();
    const payload = buildCreateProjectPayload({
      workspaceOwnerId: victimOwnerUid,
      currentUid: attackerUid,
      input: makeBaseInput({
        tenderId: '',
        managerUid: attackerUid,
        managerUids: [attackerUid],
        managers: [{ uid: attackerUid, email: 'attacker@other.com', displayName: 'Attacker' }],
      }),
      actor: { uid: attackerUid, email: 'attacker@other.com', displayName: 'Attacker' },
    });

    // Cross-workspace write must fail
    expect(
      evaluateProjectCreateRule(
        {
          auth: { uid: attackerUid, token: { email: 'attacker@other.com', email_verified: true } },
          usersByUid: {
            [attackerUid]: {
              role: 'ihale_sorumlusu',
              status: 'active',
              workspaceOwnerId: 'attacker_workspace',
              permissions: { canViewProjects: true },
            },
          },
          adminsByUid: {},
          tendersById: {},
          requestTimeMs: ts,
        },
        'prj_cross_ws_deny',
        { ...payload, createdAt: ts, updatedAt: ts }
      )
    ).toBe(false);

    // Unverified user must fail even on own workspace
    expect(
      evaluateProjectCreateRule(
        {
          auth: { uid: attackerUid, token: { email: 'attacker@other.com', email_verified: false } },
          usersByUid: {
            [attackerUid]: {
              role: 'admin',
              status: 'active',
              workspaceOwnerId: attackerUid,
              permissions: { canViewProjects: true },
            },
          },
          adminsByUid: {},
          tendersById: {},
          requestTimeMs: ts,
        },
        'prj_unverified_deny',
        { ...payload, ownerId: attackerUid, createdAt: ts, updatedAt: ts }
      )
    ).toBe(false);
  });

  it('builds multi-manager reassignment payloads and preserves all managers in memberIds', () => {
    const ownerUid = 'ckoKukTcE4UXABEk14fT8Eegtr53';
    const mgr2 = 'mgr_uid_2';
    const mgr3 = 'mgr_uid_3';
    const existingMemberList = Array.from({ length: 49 }, (_, idx) => `old_member_${idx}`);

    const { managerFields, updatePayload } = buildReassignProjectManagersPayload(
      [
        { uid: ownerUid, email: 'nitro888@gmail.com', displayName: 'Yönetici 1' },
        { uid: mgr2, email: 'mgr2@firma.com', displayName: 'Ayşe Demir' },
        { uid: mgr3, email: 'mgr3@firma.com', displayName: 'Mehmet Kaya' },
      ],
      existingMemberList,
      ownerUid
    );

    expect(managerFields.managerUids).toEqual([ownerUid, mgr2, mgr3]);
    expect(managerFields.managers).toHaveLength(3);
    expect(updatePayload.memberIds).toHaveLength(50);
    // All 3 assigned managers must be preserved even when existing members would overflow 50
    expect(updatePayload.memberIds).toEqual(expect.arrayContaining([ownerUid, mgr2, mgr3]));

    const incomingAfterUpdate = {
      ...buildCreateProjectPayload({
        workspaceOwnerId: ownerUid,
        currentUid: ownerUid,
        input: makeBaseInput(),
        memberIds: [ownerUid],
        actor: { uid: ownerUid, email: 'nitro888@gmail.com', displayName: 'Yönetici 1' },
      }),
      ...updatePayload,
      createdAt: 1000,
      updatedAt: 2000,
    };

    expect(isValidProjectRule(incomingAfterUpdate)).toBe(true);
    expect(RULES_TEXT).toContain(
      "'managerUid', 'managerEmail', 'managerName', 'managerUids', 'managers', 'memberIds', 'updatedAt'"
    );

    const adminEditPayload = buildUpdateProjectPayload(
      {
        projectCode: 'PRJ-2026-01',
        tenderId: 'ih_1e7ca9e1acdb45f1',
        tenderTrackingCode: 'IH-2026-001',
        quoteId: '',
        quoteNumber: '',
        title: 'Çoklu Yönetici Güncelleme',
        authority: 'İl Sağlık Müdürlüğü',
        contractAmount: 1500000,
        currency: 'TRY',
        startDate: '2026-05-01',
        endDate: '2026-12-31',
        status: 'aktif',
        notes: 'Yöneticiler güncellendi',
        managers: [
          { uid: ownerUid, email: 'nitro888@gmail.com', displayName: 'Yönetici 1' },
          { uid: mgr2, email: 'mgr2@firma.com', displayName: 'Ayşe Demir' },
        ],
      },
      {
        workspaceOwnerId: ownerUid,
        currentUid: ownerUid,
        preservedMemberIds: [ownerUid, 'existing_member_1'],
        includeManagers: true,
      }
    );
    expect(adminEditPayload.managerUids).toEqual([ownerUid, mgr2]);
    expect(adminEditPayload.memberIds).toEqual(
      expect.arrayContaining([ownerUid, mgr2, 'existing_member_1'])
    );
  });

  it('evaluates allow update parity for admin multi-manager reassignment (2 and 20 managers) and denies non-admin reassignment', () => {
    const evaluateProjectUpdateRule = (
      ctx: RuleSimContext,
      projectId: string,
      existing: Record<string, unknown>,
      patch: Record<string, unknown>
    ): boolean => {
      if (!ctx.auth || ctx.auth.token.email_verified !== true) return false;
      if (!isValidIdRule(projectId)) return false;

      const incoming: Record<string, unknown> = { ...existing, ...patch };
      if (incoming.ownerId !== existing.ownerId) return false;
      if (incoming.updatedAt !== ctx.requestTimeMs) return false;

      const affectedKeys = Object.keys(patch).filter(
        (k) => !(k in existing) || JSON.stringify(existing[k]) !== JSON.stringify(patch[k])
      );

      const tokenEmail = typeof ctx.auth.token.email === 'string' ? ctx.auth.token.email : '';
      const userRec = ctx.usersByUid[ctx.auth.uid];
      const isBootstrap = tokenEmail.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
      const hasActiveAdmin =
        Boolean(userRec) && userRec.status === 'active' && userRec.role === 'admin';
      const isAdmin =
        isBootstrap ||
        hasActiveAdmin ||
        (Boolean(ctx.adminsByUid[ctx.auth.uid]) && !userRec);
      const isWorkspaceAdmin =
        isBootstrap ||
        (isAdmin &&
          (ctx.auth.uid === existing.ownerId ||
            (hasActiveAdmin && userRec?.workspaceOwnerId === existing.ownerId)));

      const adminReassignKeys = new Set([
        'managerUid',
        'managerEmail',
        'managerName',
        'managerUids',
        'managers',
        'memberIds',
        'updatedAt',
      ]);

      // Fast-path 1: Admin reassigning multiple managers
      if (
        isWorkspaceAdmin &&
        affectedKeys.every((k) => adminReassignKeys.has(k)) &&
        isValidProjectManagerFieldsRule(incoming)
      ) {
        return true;
      }

      // Path 2: Admin full update
      if (isWorkspaceAdmin && isValidProjectRule(incoming)) {
        return true;
      }

      // Path 3: Assigned manager non-manager update
      const isActiveMember =
        (isBootstrap && ctx.auth.uid === existing.ownerId) ||
        (Boolean(userRec) &&
          userRec.status === 'active' &&
          (userRec.workspaceOwnerId === existing.ownerId ||
            (userRec.workspaceOwnerId === '' && ctx.auth.uid === existing.ownerId)));
      const hasProjectsView =
        isWorkspaceAdmin ||
        (isActiveMember && Boolean(userRec?.permissions?.canViewProjects === true));
      const isDocManager =
        existing.managerUid === ctx.auth.uid ||
        (Array.isArray(existing.managerUids) &&
          existing.managerUids.length <= 50 &&
          existing.managerUids.includes(ctx.auth.uid));
      const protectedForNonAdmin = new Set([
        'ownerId',
        'createdBy',
        'createdByEmail',
        'createdByName',
        'createdAt',
        'managerUid',
        'managerEmail',
        'managerName',
        'managerUids',
        'managers',
      ]);

      return (
        hasProjectsView &&
        isDocManager &&
        !affectedKeys.some((k) => protectedForNonAdmin.has(k)) &&
        isValidProjectRule(incoming)
      );
    };

    const ownerUid = 'ckoKukTcE4UXABEk14fT8Eegtr53';
    const mgr2Uid = 'mgr_uid_002';
    const tsCreate = 1000;
    const tsUpdate = 2000;

    const existingProject = {
      ...buildCreateProjectPayload({
        workspaceOwnerId: ownerUid,
        currentUid: ownerUid,
        input: makeBaseInput(),
        memberIds: [ownerUid, 'member_3', 'member_4'],
        actor: { uid: ownerUid, email: 'nitro888@gmail.com', displayName: 'Admin' },
      }),
      createdAt: tsCreate,
      updatedAt: tsCreate,
    };

    const adminCtx: RuleSimContext = {
      auth: {
        uid: ownerUid,
        token: { email: 'nitro888@gmail.com', email_verified: true },
      },
      usersByUid: {
        [ownerUid]: {
          role: 'admin',
          status: 'active',
          workspaceOwnerId: ownerUid,
          permissions: { canViewProjects: true },
        },
      },
      adminsByUid: { [ownerUid]: true },
      tendersById: { ih_1e7ca9e1acdb45f1: { ownerId: ownerUid, memberIds: [ownerUid] } },
      requestTimeMs: tsUpdate,
    };

    // 2 managers reassignment by bootstrap admin -> ALLOWED
    const { updatePayload: reassign2 } = buildReassignProjectManagersPayload(
      [
        { uid: ownerUid, email: 'nitro888@gmail.com', displayName: 'Admin' },
        { uid: mgr2Uid, email: 'mgr2@firma.com', displayName: 'Ayşe Demir' },
      ],
      [ownerUid, mgr2Uid, 'member_3', 'member_4'],
      ownerUid
    );
    expect(
      evaluateProjectUpdateRule(adminCtx, 'prj_df4f8c8809a54b9e', existingProject, {
        ...reassign2,
        updatedAt: tsUpdate,
      })
    ).toBe(true);

    // 20 managers reassignment by bootstrap admin -> ALLOWED
    const twentyManagers = Array.from({ length: 20 }, (_, i) => ({
      uid: `mgr_${String(i + 1).padStart(2, '0')}`,
      email: `mgr${i + 1}@firma.com`,
      displayName: `Yönetici ${i + 1}`,
    }));
    const { updatePayload: reassign20 } = buildReassignProjectManagersPayload(
      twentyManagers,
      [ownerUid],
      ownerUid
    );
    expect(
      evaluateProjectUpdateRule(adminCtx, 'prj_df4f8c8809a54b9e', existingProject, {
        ...reassign20,
        updatedAt: tsUpdate,
      })
    ).toBe(true);

    // Non-admin manager CANNOT reassign managers -> DENIED
    const nonAdminCtx: RuleSimContext = {
      ...adminCtx,
      auth: {
        uid: mgr2Uid,
        token: { email: 'mgr2@firma.com', email_verified: true },
      },
      usersByUid: {
        ...adminCtx.usersByUid,
        [mgr2Uid]: {
          role: 'ihale_sorumlusu',
          status: 'active',
          workspaceOwnerId: ownerUid,
          permissions: { canViewProjects: true },
        },
      },
    };
    expect(
      evaluateProjectUpdateRule(nonAdminCtx, 'prj_df4f8c8809a54b9e', existingProject, {
        ...reassign2,
        updatedAt: tsUpdate,
      })
    ).toBe(false);
  });

  it('contains salesQuotes link/status fast-path update rules in firestore.rules', () => {
    expect(RULES_TEXT).toContain('function isValidSalesQuoteLinkOrStatus(data)');
    expect(RULES_TEXT).toContain(
      "'status', 'orderConfirmedDate', 'linkedProjectId', 'linkedProjectCode', 'updatedAt'"
    );
    expect(RULES_TEXT).toContain('&& isValidSalesQuoteLinkOrStatus(incoming())');
  });
});

