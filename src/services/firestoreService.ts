import {
  collection,
  deleteDoc,
  doc,
  DocumentReference,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { auth, db, firebaseTargetInfo, handleFirestoreError, isQuotaExceededError, OperationType } from '../lib/firebase';
import {
  addDaysToDateStr,
  assembleChunksToBlob,
  computeSha256,
  encodeFileToChunks,
  generateSyncedTrackingCode,
  getTodayDateStr,
} from '../lib/trackingAndCalendar';
import {
  computeTenderPricingItem,
  summarizePricingItems,
} from '../lib/tenderPricing';
import {
  advanceRecurringDueDate,
} from '../lib/accountingUtils';
import {
  ACCOUNTING_ENTRY_CATEGORY_LABELS,
  AccountingAccount,
  AccountingAccountType,
  AccountingCheque,
  AccountingChequeDirection,
  AccountingChequeStatus,
  AccountingCompany,
  AccountingCompanyType,
  AccountingEntry,
  AccountingEntryCategory,
  AccountingEntryType,
  AccountingGoal,
  AccountingGoalType,
  AccountingPaymentMethod,
  AccountingPaymentStatus,
  AccountingRecurring,
  AccountingRecurringDirection,
  AccountingRecurringFrequency,
  AccountingTransfer,
  ActorIdentity,
  AuditLogAction,
  AuditLogChange,
  AuditLogEntityType,
  AuditLogEntry,
  BidProduct,
  BOOTSTRAP_ADMIN_EMAIL,
  COMPANY_VAULT_CATEGORY_LABELS,
  CompanyProfile,
  CompanyVaultCategory,
  CompanyVaultDocument,
  CurrencyCode,
  DEFAULT_CHECKLIST,
  DELETE_REQUEST_ENTITY_LABELS,
  DeleteRequest,
  DeleteRequestEntityType,
  formatProjectManagerNames,
  FULL_PERMISSIONS,
  isOwnRecord,
  isProjectManager,
  PROCUREMENT_LABELS,
  Project,
  ProjectManagerEntry,
  ProjectStatus,
  ProjectTransaction,
  ProjectTransactionType,
  PROJECT_TX_TYPE_LABELS,
  RecycleBinItem,
  SALES_QUOTE_DOC_TYPE_LABELS,
  SalesQuote,
  SalesQuoteDocType,
  SalesQuoteItem,
  SalesQuoteStatus,
  SCHEMA_LIMITS,
  STATUS_LABELS,
  TENDER_DOC_CATEGORY_LABELS,
  TENDER_LOSS_REASON_LABELS,
  Tender,
  TenderChecklist,
  TenderDocCategory,
  TenderDocument,
  TenderLossReason,
  SavedTenderAnalysis,
  TenderAnalysisMode,
  TenderPricingItem,
  TenderPricingSheet,
  TenderStatus,
  UserAuthStatus,
  UserAuthorization,
  UserInvite,
  UserPermissions,
  UserRole,
  VatFinancingBasis,
  WorkspaceMemberSummary,
  ZERO_PERMISSIONS,
} from '../types/tender';

function makeSafeId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${rand}`;
}

function clampString(val: unknown, max: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, max);
}

function normalizeTenderTime(val?: string): string {
  const raw = (val || '').trim();
  const match = raw.match(/^(\d{1,2}):(\d{1,2})$/);
  if (!match) return '10:00';
  const hh = Math.min(23, Math.max(0, Number(match[1])));
  const mm = Math.min(59, Math.max(0, Number(match[2])));
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function sanitizeSafeId(val: string | undefined | null, fallback: string): string {
  const trimmed = (val || '').trim();
  if (trimmed && /^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    return trimmed.slice(0, 128);
  }
  const cleanFallback = (fallback || 'system').trim();
  return /^[a-zA-Z0-9_-]+$/.test(cleanFallback) ? cleanFallback.slice(0, 128) : 'system';
}

async function deleteRefsInBatches(refs: DocumentReference[]): Promise<number> {
  if (refs.length === 0) return 0;
  let deleted = 0;
  const CHUNK_SIZE = 350;
  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const slice = refs.slice(i, i + CHUNK_SIZE);
    try {
      const batch = writeBatch(db);
      slice.forEach((ref) => batch.delete(ref));
      await batch.commit();
      deleted += slice.length;
    } catch (err) {
      if (isQuotaExceededError(err)) {
        throw err;
      }
      for (const ref of slice) {
        try {
          await deleteDoc(ref);
          deleted += 1;
        } catch (singleErr) {
          if (isQuotaExceededError(singleErr)) {
            throw singleErr;
          }
        }
      }
    }
  }
  return deleted;
}

export function buildMemberIds(
  workspaceOwnerId: string,
  extraMemberIds?: string[],
  actorUid?: string
): string[] {
  const set = new Set<string>();
  const validIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;
  const pushId = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (trimmed && validIdRegex.test(trimmed)) {
      set.add(trimmed);
    }
  };
  pushId(workspaceOwnerId);
  pushId(actorUid ?? auth.currentUser?.uid);
  if (Array.isArray(extraMemberIds)) {
    for (const id of extraMemberIds) {
      pushId(id);
    }
  }
  return Array.from(set).slice(0, 50);
}

function sameStringArray(a?: string[], b?: string[]): boolean {
  const arrA = a || [];
  const arrB = b || [];
  if (arrA.length !== arrB.length) return false;
  const setA = new Set(arrA);
  return arrB.every((item) => setA.has(item));
}

function ownerOrMemberFilter(_currentUid: string, workspaceOwnerId: string) {
  return where('ownerId', '==', workspaceOwnerId);
}

function resolveActor(actor?: ActorIdentity): ActorIdentity {
  const uid = auth.currentUser?.uid || actor?.uid || '';
  const authEmail =
    auth.currentUser?.email ||
    auth.currentUser?.providerData?.find((p) => Boolean(p?.email))?.email ||
    '';
  const email = clampString(
    (authEmail || actor?.email || '').toLowerCase(),
    SCHEMA_LIMITS.EMAIL_MAX
  );
  const displayName = clampString(
    actor?.displayName || auth.currentUser?.displayName || email || 'Kullanıcı',
    100
  );
  return { uid, email, displayName };
}

function buildCreatorFields(actor?: ActorIdentity) {
  const resolved = resolveActor(actor);
  return {
    createdBy: resolved.uid,
    createdByEmail: resolved.email,
    createdByName: resolved.displayName,
  };
}

function sanitizePermissions(p?: Partial<UserPermissions>): UserPermissions {
  return {
    canCreateTender: Boolean(p?.canCreateTender),
    canEditTender: Boolean(p?.canEditTender),
    canDeleteTender: Boolean(p?.canDeleteTender),
    canManageVault: Boolean(p?.canManageVault),
    canManageProducts: Boolean(p?.canManageProducts),
    canAnalyzeDocuments: Boolean(p?.canAnalyzeDocuments),
    canManageSettings: Boolean(p?.canManageSettings),
    canManageAccounting: Boolean(p?.canManageAccounting),
    canViewProjects: Boolean(p?.canViewProjects),
    canManageQuotes: Boolean(p?.canManageQuotes),
    canManagePricing: Boolean(p?.canManagePricing),
  };
}

// Preserves the exact keys stored on an invite document so Firestore rules equality
// (`incoming().permissions == invite.permissions`) holds for both legacy and new invites.
function preserveInvitePermissions(p?: Partial<UserPermissions>): UserPermissions {
  const base: UserPermissions = {
    canCreateTender: Boolean(p?.canCreateTender),
    canEditTender: Boolean(p?.canEditTender),
    canDeleteTender: Boolean(p?.canDeleteTender),
    canManageVault: Boolean(p?.canManageVault),
    canManageProducts: Boolean(p?.canManageProducts),
    canAnalyzeDocuments: Boolean(p?.canAnalyzeDocuments),
    canManageSettings: Boolean(p?.canManageSettings),
  };
  if (p && 'canManageAccounting' in p) {
    base.canManageAccounting = Boolean(p.canManageAccounting);
  }
  if (p && 'canViewProjects' in p) {
    base.canViewProjects = Boolean(p.canViewProjects);
  }
  if (p && 'canManageQuotes' in p) {
    base.canManageQuotes = Boolean(p.canManageQuotes);
  }
  if (p && 'canManagePricing' in p) {
    base.canManagePricing = Boolean(p.canManagePricing);
  }
  return base;
}

// 0. User Authorizations & RBAC
export function subscribeCurrentUserAuth(
  uid: string,
  onData: (authDoc: UserAuthorization | null) => void
) {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
      } else {
        onData(snap.data() as UserAuthorization);
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, path)
  );
}

export async function ensureUserAuthorization(
  firebaseUser: User
): Promise<UserAuthorization> {
  const uid = firebaseUser.uid;
  const emailLower = clampString(
    (firebaseUser.email || '').toLowerCase(),
    SCHEMA_LIMITS.EMAIL_MAX
  );
  const isBootstrap = emailLower === BOOTSTRAP_ADMIN_EMAIL;
  const userRef = doc(db, 'users', uid);
  const adminRef = doc(db, 'admins', uid);
  const path = `users/${uid}`;

  try {
    const existingSnap = await getDoc(userRef);

    if (existingSnap.exists()) {
      const data = existingSnap.data() as UserAuthorization;

      if (isBootstrap) {
        if (
          data.role !== 'admin' ||
          data.status !== 'active' ||
          data.workspaceOwnerId !== uid ||
          data.permissions?.canManagePricing !== true ||
          data.permissions?.canManageQuotes !== true ||
          data.permissions?.canViewProjects !== true ||
          data.permissions?.canManageAccounting !== true
        ) {
          const adminSnap = await getDoc(adminRef);
          if (!adminSnap.exists()) {
            await setDoc(adminRef, {
              uid,
              email: emailLower,
              grantedBy: uid,
              createdAt: serverTimestamp(),
            });
          }
          const nextManagers = Array.from(
            new Set([...(data.managerUids || []), uid])
          ).slice(0, 20);
          await updateDoc(userRef, {
            role: 'admin',
            status: 'active',
            workspaceOwnerId: uid,
            permissions: { ...FULL_PERMISSIONS },
            approvedBy: uid,
            managerUids: nextManagers,
            updatedAt: serverTimestamp(),
          });
          const updatedBootstrap: UserAuthorization = {
            ...data,
            role: 'admin',
            status: 'active',
            workspaceOwnerId: uid,
            permissions: { ...FULL_PERMISSIONS },
            approvedBy: uid,
            managerUids: nextManagers,
          };
          await safeSyncWorkspaceMemberCard(updatedBootstrap);
          return updatedBootstrap;
        }
      } else if (data.status === 'pending' && emailLower) {
        const pendingInvitesSnap = await getDocs(
          query(
            collection(db, 'userInvites'),
            where('email', '==', emailLower),
            where('status', '==', 'pending_claim')
          )
        );
        if (!pendingInvitesSnap.empty) {
          const inviteDoc = pendingInvitesSnap.docs[0];
          const invite = inviteDoc.data() as Omit<UserInvite, 'id'>;
          const managers = Array.from(
            new Set([invite.workspaceOwnerId, invite.invitedBy].filter(Boolean))
          ).slice(0, 20);
          const nextPermissions = preserveInvitePermissions(invite.permissions);
          const nextDisplayName = clampString(
            invite.displayName || data.displayName || firebaseUser.displayName || emailLower,
            100
          );
          const nextDepartment = clampString(
            invite.department || data.department || '',
            SCHEMA_LIMITS.DEPARTMENT_MAX
          );

          const batch = writeBatch(db);
          batch.update(userRef, {
            displayName: nextDisplayName,
            department: nextDepartment,
            role: invite.role,
            status: 'active' as UserAuthStatus,
            workspaceOwnerId: invite.workspaceOwnerId,
            inviteId: inviteDoc.id,
            permissions: nextPermissions,
            approvedBy: invite.invitedBy,
            managerUids: managers,
            updatedAt: serverTimestamp(),
          });
          batch.update(inviteDoc.ref, {
            status: 'claimed',
            claimedBy: uid,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();

          if (invite.role === 'admin') {
            const adminSnap = await getDoc(adminRef);
            if (!adminSnap.exists()) {
              await setDoc(adminRef, {
                uid,
                email: emailLower,
                grantedBy: invite.invitedBy,
                createdAt: serverTimestamp(),
              });
            }
          }

          const claimedAuth: UserAuthorization = {
            ...data,
            displayName: nextDisplayName,
            department: nextDepartment,
            role: invite.role,
            status: 'active',
            workspaceOwnerId: invite.workspaceOwnerId,
            inviteId: inviteDoc.id,
            permissions: nextPermissions,
            approvedBy: invite.invitedBy,
            managerUids: managers,
          };
          await safeSyncWorkspaceMemberCard(claimedAuth);
          return claimedAuth;
        }
      }

      if (!isBootstrap && data.role === 'admin' && data.status === 'active') {
        try {
          const adminSnap = await getDoc(adminRef);
          if (!adminSnap.exists()) {
            await setDoc(adminRef, {
              uid,
              email: emailLower,
              grantedBy: data.approvedBy || uid,
              createdAt: serverTimestamp(),
            });
          }
        } catch (markerErr) {
          console.warn(
            'Admin marker sync skipped:',
            markerErr instanceof Error ? markerErr.message : String(markerErr)
          );
        }
      }

      return data;
    }

    // Bootstrap Admin first login
    if (isBootstrap) {
      const payload = {
        uid,
        email: emailLower,
        displayName: clampString(firebaseUser.displayName || 'Sistem Yöneticisi', 100),
        department: 'Yönetim',
        role: 'admin' as UserRole,
        status: 'active' as UserAuthStatus,
        workspaceOwnerId: uid,
        inviteId: '',
        permissions: { ...FULL_PERMISSIONS },
        approvedBy: uid,
        managerUids: [uid],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, payload);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid,
          email: emailLower,
          grantedBy: uid,
          createdAt: serverTimestamp(),
        });
      }
      await safeSyncWorkspaceMemberCard(payload);
      return payload;
    }

    // Check email pre-authorization invite
    if (emailLower) {
      const invitesSnap = await getDocs(
        query(
          collection(db, 'userInvites'),
          where('email', '==', emailLower),
          where('status', '==', 'pending_claim')
        )
      );

      if (!invitesSnap.empty) {
        const inviteDoc = invitesSnap.docs[0];
        const invite = inviteDoc.data() as Omit<UserInvite, 'id'>;
        const managers = Array.from(
          new Set([invite.workspaceOwnerId, invite.invitedBy].filter(Boolean))
        ).slice(0, 20);

        const userPayload = {
          uid,
          email: emailLower,
          displayName: clampString(
            invite.displayName || firebaseUser.displayName || emailLower,
            100
          ),
          department: clampString(invite.department || '', SCHEMA_LIMITS.DEPARTMENT_MAX),
          role: invite.role,
          status: 'active' as UserAuthStatus,
          workspaceOwnerId: invite.workspaceOwnerId,
          inviteId: inviteDoc.id,
          permissions: preserveInvitePermissions(invite.permissions),
          approvedBy: invite.invitedBy,
          managerUids: managers,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        const batch = writeBatch(db);
        batch.set(userRef, userPayload);
        batch.update(inviteDoc.ref, {
          status: 'claimed',
          claimedBy: uid,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();

        if (invite.role === 'admin') {
          await setDoc(adminRef, {
            uid,
            email: emailLower,
            grantedBy: invite.invitedBy,
            createdAt: serverTimestamp(),
          });
        }

        await safeSyncWorkspaceMemberCard(userPayload);
        return userPayload;
      }
    }

    // Uninvited user -> Pending authorization gate
    const pendingPayload = {
      uid,
      email: emailLower,
      displayName: clampString(
        firebaseUser.displayName || emailLower || 'Kullanıcı',
        100
      ),
      department: '',
      role: 'goruntuleyici' as UserRole,
      status: 'pending' as UserAuthStatus,
      workspaceOwnerId: '',
      inviteId: '',
      permissions: { ...ZERO_PERMISSIONS },
      approvedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(userRef, pendingPayload);
    return pendingPayload;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeAllUsers(
  currentUid: string,
  isBootstrap: boolean,
  onData: (users: UserAuthorization[]) => void
) {
  const path = 'users';
  const q = isBootstrap
    ? query(collection(db, 'users'), limit(200))
    : query(
        collection(db, 'users'),
        where('managerUids', 'array-contains', currentUid),
        limit(200)
      );

  return onSnapshot(
    q,
    (snap) => {
      const items: UserAuthorization[] = snap.docs.map(
        (d) => d.data() as UserAuthorization
      );
      items.sort((a, b) => {
        const order: Record<UserAuthStatus, number> = {
          pending: 0,
          active: 1,
          suspended: 2,
        };
        const cmp = order[a.status] - order[b.status];
        if (cmp !== 0) return cmp;
        return (a.displayName || a.email).localeCompare(
          b.displayName || b.email,
          'tr'
        );
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function subscribeUserInvites(
  currentUid: string,
  isBootstrap: boolean,
  onData: (invites: UserInvite[]) => void
) {
  const path = 'userInvites';
  const q = isBootstrap
    ? query(collection(db, 'userInvites'), limit(200))
    : query(
        collection(db, 'userInvites'),
        where('invitedBy', '==', currentUid),
        limit(200)
      );

  return onSnapshot(
    q,
    (snap) => {
      const items: UserInvite[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<UserInvite, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => a.email.localeCompare(b.email, 'tr'));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export interface CreateUserInviteInput {
  email: string;
  displayName: string;
  department: string;
  role: UserRole;
  permissions: UserPermissions;
}

export async function createUserInvite(
  adminUid: string,
  workspaceOwnerId: string,
  input: CreateUserInviteInput
): Promise<string> {
  const inviteId = makeSafeId('inv');
  const path = `userInvites/${inviteId}`;
  const emailLower = clampString(
    input.email.toLowerCase(),
    SCHEMA_LIMITS.EMAIL_MAX
  );

  try {
    await setDoc(doc(db, 'userInvites', inviteId), {
      email: emailLower,
      displayName: clampString(input.displayName, 100),
      department: clampString(input.department, SCHEMA_LIMITS.DEPARTMENT_MAX),
      role: input.role,
      workspaceOwnerId,
      permissions:
        input.role === 'admin'
          ? { ...FULL_PERMISSIONS }
          : sanitizePermissions(input.permissions),
      invitedBy: adminUid,
      status: 'pending_claim',
      claimedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return inviteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteUserInvite(inviteId: string): Promise<void> {
  const path = `userInvites/${inviteId}`;
  try {
    await deleteDoc(doc(db, 'userInvites', inviteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface UpdateUserAuthInput {
  displayName: string;
  department: string;
  role: UserRole;
  status: UserAuthStatus;
  permissions: UserPermissions;
}

export async function updateUserAuthorization(
  adminUid: string,
  workspaceOwnerId: string,
  targetUser: UserAuthorization,
  updates: UpdateUserAuthInput,
  managerUids: string[]
): Promise<void> {
  const path = `users/${targetUser.uid}`;
  const effectivePermissions =
    updates.role === 'admin'
      ? { ...FULL_PERMISSIONS }
      : sanitizePermissions(updates.permissions);
  const cleanWorkspaceOwnerId = sanitizeSafeId(
    workspaceOwnerId || targetUser.workspaceOwnerId,
    targetUser.uid
  );
  const nextWorkspaceOwnerId =
    updates.status === 'active'
      ? cleanWorkspaceOwnerId
      : clampString(targetUser.workspaceOwnerId, 128);
  const normalizedManagers = Array.from(
    new Set([cleanWorkspaceOwnerId, adminUid, ...managerUids].filter((id) => typeof id === 'string' && id.trim().length > 0))
  ).slice(0, 20);

  try {
    await updateDoc(doc(db, 'users', targetUser.uid), {
      displayName: clampString(updates.displayName, 100),
      department: clampString(updates.department, SCHEMA_LIMITS.DEPARTMENT_MAX),
      role: updates.role,
      status: updates.status,
      workspaceOwnerId: nextWorkspaceOwnerId,
      permissions: effectivePermissions,
      approvedBy: adminUid,
      managerUids: normalizedManagers,
      updatedAt: serverTimestamp(),
    });

    const shouldBeAdmin = updates.role === 'admin' && updates.status === 'active';
    const needsAdminMarkerSync =
      shouldBeAdmin || targetUser.role === 'admin' || targetUser.status !== updates.status;

    if (needsAdminMarkerSync) {
      const adminRef = doc(db, 'admins', targetUser.uid);
      const adminSnap = await getDoc(adminRef);

      if (shouldBeAdmin && !adminSnap.exists()) {
        await setDoc(adminRef, {
          uid: targetUser.uid,
          email: targetUser.email.toLowerCase(),
          grantedBy: adminUid,
          createdAt: serverTimestamp(),
        });
      } else if (!shouldBeAdmin && adminSnap.exists() && targetUser.uid !== adminUid) {
        await deleteDoc(adminRef);
      }
    }
    await upsertWorkspaceMemberSummary(
      {
        uid: targetUser.uid,
        ownerId: nextWorkspaceOwnerId,
        displayName: clampString(updates.displayName, 100),
        department: clampString(updates.department, SCHEMA_LIMITS.DEPARTMENT_MAX),
        role: updates.role,
        status: updates.status,
      },
      normalizedManagers
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteUserAuthorization(targetUid: string): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    const adminRef = doc(db, 'admins', targetUid);
    const adminSnap = await getDoc(adminRef);
    if (adminSnap.exists()) {
      await deleteDoc(adminRef);
    }
    const memberRef = doc(db, 'workspaceMembers', targetUid);
    try {
      const memberSnap = await getDoc(memberRef);
      if (memberSnap.exists()) {
        await deleteDoc(memberRef);
      }
    } catch {
      // Directory cleanup is best-effort
    }
    await deleteDoc(doc(db, 'users', targetUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

async function commitInChunks(
  ops: { ref: DocumentReference; data: Record<string, unknown> }[]
): Promise<number> {
  const CHUNK_SIZE = 350;
  let updatedCount = 0;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const slice = ops.slice(i, i + CHUNK_SIZE);
    try {
      const batch = writeBatch(db);
      for (const op of slice) {
        batch.update(op.ref, op.data);
      }
      await batch.commit();
      updatedCount += slice.length;
    } catch (batchErr) {
      if (isQuotaExceededError(batchErr)) {
        throw batchErr;
      }
      // Fall back to individual updates so one legacy doc never aborts the entire sync
      for (const op of slice) {
        try {
          await updateDoc(op.ref, op.data);
          updatedCount += 1;
        } catch (itemErr) {
          if (isQuotaExceededError(itemErr)) {
            throw itemErr;
          }
          // Skip doc that cannot be updated
        }
      }
    }
  }
  return updatedCount;
}

export async function syncWorkspaceMemberIds(
  workspaceOwnerId: string,
  activeMemberUids: string[]
): Promise<number> {
  const normalizedMembers = buildMemberIds(workspaceOwnerId, activeMemberUids);
  const path = `workspaceSync/${workspaceOwnerId}`;
  const ops: { ref: DocumentReference; data: Record<string, unknown> }[] = [];

  try {
    const profileRef = doc(db, 'companyProfiles', workspaceOwnerId);
    const profileSnap = await getDoc(profileRef);
    if (profileSnap.exists()) {
      const existingMembers = (profileSnap.data() as CompanyProfile).memberIds;
      if (!sameStringArray(existingMembers, normalizedMembers)) {
        ops.push({
          ref: profileRef,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const tendersSnap = await getDocs(
      query(collection(db, 'tenders'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const tDoc of tendersSnap.docs) {
      const existingMembers = (tDoc.data() as Tender).memberIds;
      if (!sameStringArray(existingMembers, normalizedMembers)) {
        ops.push({
          ref: tDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }

      const docsSnap = await getDocs(
        query(
          collection(db, 'tenders', tDoc.id, 'documents'),
          where('ownerId', '==', workspaceOwnerId)
        )
      );
      for (const dDoc of docsSnap.docs) {
        const dExisting = (dDoc.data() as TenderDocument).memberIds;
        if (!sameStringArray(dExisting, normalizedMembers)) {
          ops.push({
            ref: dDoc.ref,
            data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
          });
        }
      }
    }

    const vaultSnap = await getDocs(
      query(collection(db, 'companyVault'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const vDoc of vaultSnap.docs) {
      const vExisting = (vDoc.data() as CompanyVaultDocument).memberIds;
      if (!sameStringArray(vExisting, normalizedMembers)) {
        ops.push({
          ref: vDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const productsSnap = await getDocs(
      query(collection(db, 'bidProducts'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const pDoc of productsSnap.docs) {
      const pExisting = (pDoc.data() as BidProduct).memberIds;
      if (!sameStringArray(pExisting, normalizedMembers)) {
        ops.push({
          ref: pDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const accCompaniesSnap = await getDocs(
      query(collection(db, 'accountingCompanies'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const cDoc of accCompaniesSnap.docs) {
      const cExisting = (cDoc.data() as AccountingCompany).memberIds;
      if (!sameStringArray(cExisting, normalizedMembers)) {
        ops.push({
          ref: cDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const accEntriesSnap = await getDocs(
      query(collection(db, 'accountingEntries'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const eDoc of accEntriesSnap.docs) {
      const eExisting = (eDoc.data() as AccountingEntry).memberIds;
      if (!sameStringArray(eExisting, normalizedMembers)) {
        ops.push({
          ref: eDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const accChequesSnap = await getDocs(
      query(collection(db, 'accountingCheques'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const qDoc of accChequesSnap.docs) {
      const qExisting = (qDoc.data() as AccountingCheque).memberIds;
      if (!sameStringArray(qExisting, normalizedMembers)) {
        ops.push({
          ref: qDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const projectsSnap = await getDocs(
      query(collection(db, 'projects'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const prDoc of projectsSnap.docs) {
      const prExisting = (prDoc.data() as Project).memberIds;
      if (!sameStringArray(prExisting, normalizedMembers)) {
        ops.push({
          ref: prDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const projectTxsSnap = await getDocs(
      query(collection(db, 'projectTransactions'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const ptDoc of projectTxsSnap.docs) {
      const ptExisting = (ptDoc.data() as ProjectTransaction).memberIds;
      if (!sameStringArray(ptExisting, normalizedMembers)) {
        ops.push({
          ref: ptDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const salesQuotesSnap = await getDocs(
      query(collection(db, 'salesQuotes'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const sqDoc of salesQuotesSnap.docs) {
      const sqExisting = (sqDoc.data() as SalesQuote).memberIds;
      if (!sameStringArray(sqExisting, normalizedMembers)) {
        ops.push({
          ref: sqDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const pricingSnap = await getDocs(
      query(collection(db, 'tenderPricingSheets'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const prcDoc of pricingSnap.docs) {
      const prcExisting = (prcDoc.data() as TenderPricingSheet).memberIds;
      if (!sameStringArray(prcExisting, normalizedMembers)) {
        ops.push({
          ref: prcDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const accAccountsSnap = await getDocs(
      query(collection(db, 'accountingAccounts'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const aDoc of accAccountsSnap.docs) {
      const aExisting = (aDoc.data() as AccountingAccount).memberIds;
      if (!sameStringArray(aExisting, normalizedMembers)) {
        ops.push({
          ref: aDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const accTransfersSnap = await getDocs(
      query(collection(db, 'accountingTransfers'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const tDoc of accTransfersSnap.docs) {
      const tExisting = (tDoc.data() as AccountingTransfer).memberIds;
      if (!sameStringArray(tExisting, normalizedMembers)) {
        ops.push({
          ref: tDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const accRecurringSnap = await getDocs(
      query(collection(db, 'accountingRecurring'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const recDoc of accRecurringSnap.docs) {
      const recExisting = (recDoc.data() as AccountingRecurring).memberIds;
      if (!sameStringArray(recExisting, normalizedMembers)) {
        ops.push({
          ref: recDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const accGoalsSnap = await getDocs(
      query(collection(db, 'accountingGoals'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const gDoc of accGoalsSnap.docs) {
      const gExisting = (gDoc.data() as AccountingGoal).memberIds;
      if (!sameStringArray(gExisting, normalizedMembers)) {
        ops.push({
          ref: gDoc.ref,
          data: { memberIds: normalizedMembers, updatedAt: serverTimestamp() },
        });
      }
    }

    const trashSnap = await getDocs(
      query(collection(db, 'recycleBin'), where('ownerId', '==', workspaceOwnerId))
    );
    for (const rDoc of trashSnap.docs) {
      const rExisting = (rDoc.data() as RecycleBinItem).memberIds;
      if (!sameStringArray(rExisting, normalizedMembers)) {
        ops.push({
          ref: rDoc.ref,
          data: { memberIds: normalizedMembers },
        });
      }
    }

    if (ops.length > 0) {
      return await commitInChunks(ops);
    }
    return 0;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// 1. Company Profile
export function subscribeCompanyProfile(
  workspaceOwnerId: string,
  onData: (profile: CompanyProfile | null) => void
) {
  const path = `companyProfiles/${workspaceOwnerId}`;
  return onSnapshot(
    doc(db, 'companyProfiles', workspaceOwnerId),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
      } else {
        onData(snap.data() as CompanyProfile);
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, path)
  );
}

export async function saveCompanyProfile(
  workspaceOwnerId: string,
  input: Omit<CompanyProfile, 'ownerId' | 'updatedAt' | 'memberIds'>,
  memberIds?: string[]
): Promise<void> {
  const path = `companyProfiles/${workspaceOwnerId}`;
  const payload = {
    ownerId: workspaceOwnerId,
    companyName:
      clampString(input.companyName, SCHEMA_LIMITS.COMPANY_NAME_MAX) || 'Kurumsal Firma',
    taxOffice: clampString(input.taxOffice, SCHEMA_LIMITS.TAX_OFFICE_MAX),
    taxNumber: clampString(input.taxNumber, SCHEMA_LIMITS.TAX_NUMBER_MAX),
    authorizedPerson: clampString(input.authorizedPerson, SCHEMA_LIMITS.PERSON_MAX),
    phone: clampString(input.phone, SCHEMA_LIMITS.PHONE_MAX),
    email: clampString(input.email, SCHEMA_LIMITS.EMAIL_MAX),
    defaultReminderDays: Math.max(0, Math.min(30, Number(input.defaultReminderDays) || 3)),
    notificationEmails: clampString(
      input.notificationEmails || '',
      SCHEMA_LIMITS.NOTIFICATION_EMAILS_MAX
    ),
    whatsappPhone: clampString(input.whatsappPhone || '', SCHEMA_LIMITS.PHONE_MAX),
    emailRemindersEnabled: Boolean(input.emailRemindersEnabled),
    reminderLeadDays: Math.max(
      0,
      Math.min(30, Number(input.reminderLeadDays ?? input.defaultReminderDays ?? 3) || 0)
    ),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'companyProfiles', workspaceOwnerId), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// 2. Tenders
export function subscribeTenders(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (tenders: Tender[]) => void
) {
  const path = 'tenders';
  const q = query(
    collection(db, 'tenders'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: Tender[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<Tender, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const cmp = a.tenderDate.localeCompare(b.tenderDate);
        if (cmp !== 0) return cmp;
        return a.tenderTime.localeCompare(b.tenderTime);
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export type TenderInput = Omit<
  Tender,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

const TENDER_PROCUREMENT_TYPES = new Set([
  'acik_ihale',
  'belli_istekliler',
  'pazarlik',
  'dogrudan_temin',
]);

const TENDER_STATUSES = new Set([
  'hazirlik',
  'onay_bekliyor',
  'teslim_edildi',
  'kazanildi',
  'kaybedildi',
  'sonuclandi',
  'iptal',
]);

const TENDER_LOSS_REASONS = new Set([
  '',
  'fiyat_yuksekligi',
  'teknik_yetersizlik',
  'evrak_teminat_eksikligi',
  'asiri_dusuk',
  'sure_teslimat',
  'diger',
]);

const TENDER_CURRENCY_CODES = new Set(['TRY', 'USD', 'EUR']);

function finiteNonNegNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val >= 0 ? val : 0;
  }
  if (typeof val === 'string') {
    const normalized = val.trim().replace(/\s+/g, '').replace(',', '.');
    if (!normalized) return 0;
    const n = Number(normalized);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }
  return 0;
}

export function normalizeTenderChecklist(c?: Partial<TenderChecklist>): TenderChecklist {
  return {
    idariSartname: Boolean(c?.idariSartname),
    teknikSartname: Boolean(c?.teknikSartname),
    teklifMektubu: Boolean(c?.teklifMektubu),
    geciciTeminat: Boolean(c?.geciciTeminat),
    imzaSirkuleri: Boolean(c?.imzaSirkuleri),
    birimFiyat: Boolean(c?.birimFiyat),
  };
}

function normalizeTenderCurrency(val?: unknown): CurrencyCode {
  const upper = clampString(val, 3).toUpperCase();
  return TENDER_CURRENCY_CODES.has(upper) ? (upper as CurrencyCode) : 'TRY';
}

function normalizeWinningCurrency(val?: unknown): CurrencyCode | '' {
  const upper = clampString(val, 3).toUpperCase();
  return TENDER_CURRENCY_CODES.has(upper) ? (upper as CurrencyCode) : '';
}

function normalizeTenderProcurementType(val?: unknown): Tender['procurementType'] {
  const clean = clampString(val, 32);
  return TENDER_PROCUREMENT_TYPES.has(clean)
    ? (clean as Tender['procurementType'])
    : 'acik_ihale';
}

function normalizeTenderStatusValue(val?: unknown): TenderStatus {
  const clean = clampString(val, 32);
  return TENDER_STATUSES.has(clean) ? (clean as TenderStatus) : 'hazirlik';
}

function normalizeTenderLossReason(val?: unknown): TenderLossReason | '' {
  const clean = clampString(val, 40);
  return TENDER_LOSS_REASONS.has(clean) ? (clean as TenderLossReason | '') : '';
}

export interface BuildCreateTenderPayloadParams {
  workspaceOwnerId: string;
  currentUid: string;
  input: TenderInput;
  memberIds?: string[];
  actor: ActorIdentity;
}

export function buildCreateTenderPayload(params: BuildCreateTenderPayloadParams) {
  const validIdRegex = /^[a-zA-Z0-9_-]+$/;
  const currentUid = clampString(params.currentUid, 128);
  if (!currentUid || !validIdRegex.test(currentUid)) {
    throw new Error('İhale oluşturmak için geçerli aktif oturum UID gereklidir.');
  }
  const effectiveOwnerId = clampString(params.workspaceOwnerId || currentUid, 128);
  if (!validIdRegex.test(effectiveOwnerId)) {
    throw new Error('Geçersiz çalışma alanı sahip kimliği (ownerId).');
  }

  const tenderDate = normalizeRequiredDateStr(params.input.tenderDate);
  const trackingCode =
    clampString(params.input.trackingCode, SCHEMA_LIMITS.TRACKING_CODE_MAX) ||
    generateSyncedTrackingCode(tenderDate, []);
  const title = clampString(params.input.title, SCHEMA_LIMITS.TITLE_MAX) || 'İhale Kaydı';
  const authority =
    clampString(params.input.authority, SCHEMA_LIMITS.AUTHORITY_MAX) || 'İhale Makamı';
  const createdByEmail = clampString(
    typeof params.actor.email === 'string' ? params.actor.email.toLowerCase() : '',
    SCHEMA_LIMITS.EMAIL_MAX
  );
  const createdByName = clampString(
    params.actor.displayName || createdByEmail || 'Kullanıcı',
    100
  );
  const cleanMemberIds = buildMemberIds(effectiveOwnerId, params.memberIds, currentUid);

  return {
    ownerId: effectiveOwnerId,
    trackingCode,
    ikn: clampString(params.input.ikn, SCHEMA_LIMITS.IKN_MAX),
    title,
    authority,
    tenderDate,
    tenderTime: normalizeTenderTime(params.input.tenderTime),
    location: clampString(params.input.location, SCHEMA_LIMITS.LOCATION_MAX),
    procurementType: normalizeTenderProcurementType(params.input.procurementType),
    estimatedAmount: finiteNonNegNumber(params.input.estimatedAmount),
    bidBondAmount: finiteNonNegNumber(params.input.bidBondAmount),
    currency: normalizeTenderCurrency(params.input.currency),
    status: normalizeTenderStatusValue(params.input.status),
    notes: clampString(params.input.notes, SCHEMA_LIMITS.NOTES_MAX),
    checklist: normalizeTenderChecklist(params.input.checklist || DEFAULT_CHECKLIST),
    winnerCompany: clampString(
      params.input.winnerCompany,
      SCHEMA_LIMITS.WINNER_COMPANY_MAX
    ),
    winningPrice: finiteNonNegNumber(params.input.winningPrice),
    winningCurrency: normalizeWinningCurrency(params.input.winningCurrency),
    lossReason: normalizeTenderLossReason(params.input.lossReason),
    lossDetail: clampString(params.input.lossDetail, SCHEMA_LIMITS.LOSS_DETAIL_MAX),
    resultDate: normalizeOptionalDateStr(params.input.resultDate),
    memberIds: cleanMemberIds,
    createdBy: currentUid,
    createdByEmail,
    createdByName,
  };
}

export function buildUpdateTenderPayload(input: Partial<TenderInput>): Record<string, unknown> {
  const updateData: Record<string, unknown> = {};
  if (input.trackingCode !== undefined) {
    const clean = clampString(input.trackingCode, SCHEMA_LIMITS.TRACKING_CODE_MAX);
    if (clean) updateData.trackingCode = clean;
  }
  if (input.ikn !== undefined) updateData.ikn = clampString(input.ikn, SCHEMA_LIMITS.IKN_MAX);
  if (input.title !== undefined) {
    const clean = clampString(input.title, SCHEMA_LIMITS.TITLE_MAX);
    if (clean) updateData.title = clean;
  }
  if (input.authority !== undefined) {
    const clean = clampString(input.authority, SCHEMA_LIMITS.AUTHORITY_MAX);
    if (clean) updateData.authority = clean;
  }
  if (input.tenderDate !== undefined) {
    updateData.tenderDate = normalizeRequiredDateStr(input.tenderDate);
  }
  if (input.tenderTime !== undefined) {
    updateData.tenderTime = normalizeTenderTime(input.tenderTime);
  }
  if (input.location !== undefined) {
    updateData.location = clampString(input.location, SCHEMA_LIMITS.LOCATION_MAX);
  }
  if (input.procurementType !== undefined) {
    updateData.procurementType = normalizeTenderProcurementType(input.procurementType);
  }
  if (input.estimatedAmount !== undefined) {
    updateData.estimatedAmount = finiteNonNegNumber(input.estimatedAmount);
  }
  if (input.bidBondAmount !== undefined) {
    updateData.bidBondAmount = finiteNonNegNumber(input.bidBondAmount);
  }
  if (input.currency !== undefined) {
    updateData.currency = normalizeTenderCurrency(input.currency);
  }
  if (input.status !== undefined) {
    updateData.status = normalizeTenderStatusValue(input.status);
  }
  if (input.notes !== undefined) {
    updateData.notes = clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX);
  }
  if (input.checklist !== undefined) {
    updateData.checklist = normalizeTenderChecklist(input.checklist);
  }
  if (input.winnerCompany !== undefined) {
    updateData.winnerCompany = clampString(
      input.winnerCompany,
      SCHEMA_LIMITS.WINNER_COMPANY_MAX
    );
  }
  if (input.winningPrice !== undefined) {
    updateData.winningPrice = finiteNonNegNumber(input.winningPrice);
  }
  if (input.winningCurrency !== undefined) {
    updateData.winningCurrency = normalizeWinningCurrency(input.winningCurrency);
  }
  if (input.lossReason !== undefined) {
    updateData.lossReason = normalizeTenderLossReason(input.lossReason);
  }
  if (input.lossDetail !== undefined) {
    updateData.lossDetail = clampString(input.lossDetail, SCHEMA_LIMITS.LOSS_DETAIL_MAX);
  }
  if (input.resultDate !== undefined) {
    updateData.resultDate = normalizeOptionalDateStr(input.resultDate);
  }
  return updateData;
}

export async function createTender(
  workspaceOwnerId: string,
  input: TenderInput,
  memberIds?: string[],
  actor?: ActorIdentity,
  authDiag?: {
    userWorkspaceOwnerId?: string;
    userRole?: string;
    userStatus?: string;
    canCreateTender?: boolean;
  }
): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('İhale oluşturmak için aktif oturum gereklidir.');
  }
  if (!currentUser.emailVerified) {
    throw new Error('İhale oluşturmak için doğrulanmış e-posta adresi gereklidir.');
  }

  const tenderId = makeSafeId('ih');
  const path = `tenders/${tenderId}`;
  const resolvedActor = resolveActor(actor);
  const basePayload = buildCreateTenderPayload({
    workspaceOwnerId,
    currentUid: currentUser.uid,
    input,
    memberIds,
    actor: resolvedActor,
  });
  const payload = {
    ...basePayload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'tenders', tenderId), payload);
    await safeRecordAuditLog({
      ownerId: basePayload.ownerId,
      tenderId,
      entityType: 'tender',
      entityId: tenderId,
      entityTitle: clampString(`${basePayload.trackingCode} · ${basePayload.title}`, 200),
      action: 'create',
      summary: `${resolvedActor.displayName} tarafından "${clampString(basePayload.title, 120)}" ihalesi oluşturuldu.`,
      changes: [
        {
          field: 'status',
          label: 'İlk Durum',
          oldValue: '-',
          newValue: STATUS_LABELS[basePayload.status] || basePayload.status,
        },
        {
          field: 'tenderDate',
          label: 'İhale Tarihi',
          oldValue: '-',
          newValue: `${basePayload.tenderDate} ${basePayload.tenderTime}`,
        },
      ],
      actor: resolvedActor,
      memberIds: basePayload.memberIds,
    });
    return tenderId;
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    let ruleDiag: Record<string, unknown> | undefined;
    if (code.includes('permission-denied')) {
      let liveUserDoc: Record<string, unknown> = { checked: false };
      try {
        const liveSnap = await getDoc(doc(db, 'users', currentUser.uid));
        if (liveSnap.exists()) {
          const d = liveSnap.data() as Record<string, unknown>;
          const perms =
            d.permissions && typeof d.permissions === 'object'
              ? (d.permissions as Record<string, unknown>)
              : null;
          liveUserDoc = {
            checked: true,
            exists: true,
            status: d.status ?? null,
            role: d.role ?? null,
            workspaceOwnerId: d.workspaceOwnerId ?? null,
            hasPermissionsMap: Boolean(perms),
            canCreateTender: perms ? perms.canCreateTender ?? null : null,
            canEditTender: perms ? perms.canEditTender ?? null : null,
          };
        } else {
          liveUserDoc = { checked: true, exists: false };
        }
      } catch (probeErr) {
        liveUserDoc = {
          checked: true,
          probeError: probeErr instanceof Error ? probeErr.message : String(probeErr),
        };
      }

      ruleDiag = {
        targetProject: firebaseTargetInfo.projectId,
        targetDatabase: firebaseTargetInfo.firestoreDatabaseId,
        ownerId: basePayload.ownerId,
        createdBy: basePayload.createdBy,
        tenderId,
        userWorkspaceOwnerId: authDiag?.userWorkspaceOwnerId ?? null,
        ownerMatchesWorkspace:
          authDiag?.userWorkspaceOwnerId !== undefined
            ? authDiag.userWorkspaceOwnerId === basePayload.ownerId ||
              (authDiag.userWorkspaceOwnerId === '' &&
                basePayload.ownerId === basePayload.createdBy)
            : null,
        userRole: authDiag?.userRole ?? null,
        userStatus: authDiag?.userStatus ?? null,
        canCreateTender: authDiag?.canCreateTender ?? null,
        liveUserDoc,
        payloadKeys: Object.keys(payload),
        tenderDate: basePayload.tenderDate,
        tenderTime: basePayload.tenderTime,
        currency: basePayload.currency,
        procurementType: basePayload.procurementType,
        status: basePayload.status,
        memberIdsCount: basePayload.memberIds.length,
        checklistKeys: Object.keys(basePayload.checklist),
        trackingCodeLen: basePayload.trackingCode.length,
        titleLen: basePayload.title.length,
        authorityLen: basePayload.authority.length,
        iknLen: basePayload.ikn.length,
        locationLen: basePayload.location.length,
        notesLen: basePayload.notes.length,
        createdByNameLen: basePayload.createdByName.length,
        emailsMatch:
          Boolean(currentUser.email) &&
          basePayload.createdByEmail.toLowerCase() === currentUser.email!.toLowerCase(),
        estimatedAmountValid:
          typeof basePayload.estimatedAmount === 'number' &&
          Number.isFinite(basePayload.estimatedAmount) &&
          basePayload.estimatedAmount >= 0,
        bidBondAmountValid:
          typeof basePayload.bidBondAmount === 'number' &&
          Number.isFinite(basePayload.bidBondAmount) &&
          basePayload.bidBondAmount >= 0,
        winningPriceValid:
          typeof basePayload.winningPrice === 'number' &&
          Number.isFinite(basePayload.winningPrice) &&
          basePayload.winningPrice >= 0,
        optionalStringsNonNull:
          typeof basePayload.winnerCompany === 'string' &&
          typeof basePayload.winningCurrency === 'string' &&
          typeof basePayload.lossReason === 'string' &&
          typeof basePayload.lossDetail === 'string' &&
          typeof basePayload.resultDate === 'string',
        memberIdsValid:
          Array.isArray(basePayload.memberIds) &&
          basePayload.memberIds.length > 0 &&
          basePayload.memberIds.every(
            (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)
          ),
      };
      console.error('[CreateTender][RuleDiagnostic]', {
        ...ruleDiag,
        authUid: currentUser.uid,
        authEmail: currentUser.email,
        emailVerified: currentUser.emailVerified,
        createdByEmail: basePayload.createdByEmail,
      });
    }
    handleFirestoreError(error, OperationType.CREATE, path, ruleDiag);
  }
}

export async function updateTender(
  tenderId: string,
  input: Partial<TenderInput>,
  options?: {
    currentUid?: string;
    workspaceOwnerId?: string;
    canSyncProducts?: boolean;
    actor?: ActorIdentity;
    previousTender?: Tender;
    memberIds?: string[];
  }
): Promise<void> {
  const path = `tenders/${tenderId}`;
  const updateData: Record<string, unknown> = {
    ...buildUpdateTenderPayload(input),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'tenders', tenderId), updateData);
    const activeUid = options?.currentUid || auth.currentUser?.uid;
    const ownerId =
      options?.previousTender?.ownerId || options?.workspaceOwnerId || activeUid;
    const allowProductSync = options?.canSyncProducts ?? true;

    if (input.trackingCode !== undefined && activeUid && ownerId && allowProductSync) {
      try {
        const nextCode = clampString(
          input.trackingCode,
          SCHEMA_LIMITS.TRACKING_CODE_MAX
        );
        const linkedSnap = await getDocs(
          query(
            collection(db, 'bidProducts'),
            ownerOrMemberFilter(activeUid, ownerId),
            where('tenderId', '==', tenderId)
          )
        );
        if (!linkedSnap.empty) {
          await commitInChunks(
            linkedSnap.docs.map((p) => ({
              ref: p.ref,
              data: {
                tenderTrackingCode: nextCode,
                updatedAt: serverTimestamp(),
              },
            }))
          );
        }
      } catch (syncErr) {
        if (isQuotaExceededError(syncErr)) {
          throw syncErr;
        }
        console.warn(
          '[UpdateTender] Bağlı ürün kartları takip kodu güncellenemedi:',
          syncErr instanceof Error ? syncErr.message : String(syncErr)
        );
      }
    }

    if (ownerId) {
      const resolvedActor = resolveActor(options?.actor);
      const changes = computeTenderChanges(options?.previousTender || null, input);
      if (changes.length > 0 || !options?.previousTender) {
        const statusChanged = changes.some((c) => c.field === 'status');
        const nextTitle =
          input.title || options?.previousTender?.title || 'İhale Kaydı';
        const nextCode =
          input.trackingCode || options?.previousTender?.trackingCode || '';
        await safeRecordAuditLog({
          ownerId,
          tenderId,
          entityType: 'tender',
          entityId: tenderId,
          entityTitle: clampString(
            nextCode ? `${nextCode} · ${nextTitle}` : nextTitle,
            200
          ),
          action: statusChanged ? 'status_change' : 'update',
          summary: `${resolvedActor.displayName} tarafından ${
            changes.length > 0
              ? `${changes.map((c) => c.label).slice(0, 3).join(', ')} güncellendi`
              : 'ihale bilgileri güncellendi'
          }.`,
          changes,
          actor: resolvedActor,
          memberIds: options?.memberIds || options?.previousTender?.memberIds,
        });
      }
    }
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    const diag = code.includes('permission-denied')
      ? {
          targetProject: firebaseTargetInfo.projectId,
          targetDatabase: firebaseTargetInfo.firestoreDatabaseId,
          tenderId,
          updatedKeys: Object.keys(updateData),
          previousOwnerId: options?.previousTender?.ownerId || null,
          previousStatus: options?.previousTender?.status || null,
          workspaceOwnerId: options?.workspaceOwnerId || null,
        }
      : undefined;
    handleFirestoreError(error, OperationType.UPDATE, path, diag);
  }
}

export interface TenderOutcomeInput {
  status: TenderStatus;
  winnerCompany?: string;
  winningPrice?: number;
  winningCurrency?: CurrencyCode | '';
  lossReason?: TenderLossReason | '';
  lossDetail?: string;
  resultDate?: string;
}

export async function updateTenderOutcome(
  tenderId: string,
  workspaceOwnerId: string,
  outcome: TenderOutcomeInput,
  options?: {
    actor?: ActorIdentity;
    previousTender?: Tender;
    memberIds?: string[];
  }
): Promise<void> {
  const path = `tenders/${tenderId}`;
  const normalizedStatus = normalizeTenderStatusValue(outcome.status);
  const isLost = normalizedStatus === 'kaybedildi';
  const normalizedResultDate = outcome.resultDate
    ? normalizeOptionalDateStr(outcome.resultDate) || getTodayDateStr()
    : getTodayDateStr();

  const payload: Record<string, unknown> = {
    status: normalizedStatus,
    winnerCompany: isLost
      ? clampString(outcome.winnerCompany || '', SCHEMA_LIMITS.WINNER_COMPANY_MAX)
      : '',
    winningPrice: isLost ? finiteNonNegNumber(outcome.winningPrice) : 0,
    winningCurrency: isLost ? normalizeWinningCurrency(outcome.winningCurrency) : '',
    lossReason: isLost ? normalizeTenderLossReason(outcome.lossReason) : '',
    lossDetail: isLost
      ? clampString(outcome.lossDetail || '', SCHEMA_LIMITS.LOSS_DETAIL_MAX)
      : '',
    resultDate: normalizedResultDate,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'tenders', tenderId), payload);
    const resolvedActor = resolveActor(options?.actor);
    const prev = options?.previousTender || null;
    const changes = computeTenderChanges(prev, {
      status: normalizedStatus,
      winnerCompany: payload.winnerCompany as string,
      winningPrice: payload.winningPrice as number,
      winningCurrency: (payload.winningCurrency || undefined) as CurrencyCode | undefined,
      lossReason: payload.lossReason as TenderLossReason | '',
      lossDetail: payload.lossDetail as string,
      resultDate: payload.resultDate as string,
    });
    const nextTitle = prev?.title || 'İhale Kaydı';
    const nextCode = prev?.trackingCode || '';
    const statusLabel = STATUS_LABELS[normalizedStatus] || normalizedStatus;
    const summaryText =
      isLost && outcome.winnerCompany
        ? `${resolvedActor.displayName} sonucu "${statusLabel}" olarak işledi (Kazanan: ${outcome.winnerCompany}).`
        : `${resolvedActor.displayName} ihale sonucunu "${statusLabel}" olarak güncelledi.`;

    await safeRecordAuditLog({
      ownerId: workspaceOwnerId,
      tenderId,
      entityType: 'tender',
      entityId: tenderId,
      entityTitle: clampString(
        nextCode ? `${nextCode} · ${nextTitle}` : nextTitle,
        200
      ),
      action: 'status_change',
      summary: summaryText,
      changes,
      actor: resolvedActor,
      memberIds: options?.memberIds || prev?.memberIds,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTenderChecklist(
  tenderId: string,
  checklist: TenderChecklist,
  options?: {
    workspaceOwnerId?: string;
    previousTender?: Tender;
    actor?: ActorIdentity;
    memberIds?: string[];
  }
): Promise<void> {
  const path = `tenders/${tenderId}`;
  const normalizedChecklist = normalizeTenderChecklist(checklist);
  try {
    await updateDoc(doc(db, 'tenders', tenderId), {
      checklist: normalizedChecklist,
      updatedAt: serverTimestamp(),
    });
    const ownerId =
      options?.workspaceOwnerId || options?.previousTender?.ownerId || '';
    if (ownerId) {
      const resolvedActor = resolveActor(options?.actor);
      const changes = computeTenderChanges(options?.previousTender || null, {
        checklist: normalizedChecklist,
      });
      if (changes.length > 0) {
        const nextTitle = options?.previousTender?.title || 'İhale Kaydı';
        const nextCode = options?.previousTender?.trackingCode || '';
        await safeRecordAuditLog({
          ownerId,
          tenderId,
          entityType: 'tender',
          entityId: tenderId,
          entityTitle: clampString(
            nextCode ? `${nextCode} · ${nextTitle}` : nextTitle,
            200
          ),
          action: 'checklist',
          summary: `${resolvedActor.displayName} ihale kontrol listesini güncelledi.`,
          changes,
          actor: resolvedActor,
          memberIds: options?.memberIds || options?.previousTender?.memberIds,
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTenderStatus(
  tenderId: string,
  status: TenderStatus,
  options?: {
    workspaceOwnerId?: string;
    previousTender?: Tender;
    actor?: ActorIdentity;
    memberIds?: string[];
  }
): Promise<void> {
  const path = `tenders/${tenderId}`;
  const normalizedStatus = normalizeTenderStatusValue(status);
  try {
    await updateDoc(doc(db, 'tenders', tenderId), {
      status: normalizedStatus,
      updatedAt: serverTimestamp(),
    });
    const ownerId =
      options?.workspaceOwnerId || options?.previousTender?.ownerId || '';
    if (ownerId) {
      const resolvedActor = resolveActor(options?.actor);
      const changes = computeTenderChanges(options?.previousTender || null, {
        status: normalizedStatus,
      });
      const nextTitle = options?.previousTender?.title || 'İhale Kaydı';
      const nextCode = options?.previousTender?.trackingCode || '';
      await safeRecordAuditLog({
        ownerId,
        tenderId,
        entityType: 'tender',
        entityId: tenderId,
        entityTitle: clampString(
          nextCode ? `${nextCode} · ${nextTitle}` : nextTitle,
          200
        ),
        action: 'status_change',
        summary: `${resolvedActor.displayName} durumu "${STATUS_LABELS[status] || status}" olarak değiştirdi.`,
        changes,
        actor: resolvedActor,
        memberIds: options?.memberIds || options?.previousTender?.memberIds,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

async function permanentlyPurgeTenderDoc(
  tenderId: string,
  docId: string,
  currentUid: string,
  ownerId: string,
  isAdmin: boolean
): Promise<number> {
  let deleted = 0;
  const chunksRef = collection(db, 'tenders', tenderId, 'documents', docId, 'chunks');
  const chunksSnap = await getDocs(
    isAdmin ? chunksRef : query(chunksRef, ownerOrMemberFilter(currentUid, ownerId))
  );
  if (!chunksSnap.empty) {
    deleted += await deleteRefsInBatches(chunksSnap.docs.map((c) => c.ref));
  }
  await deleteDoc(doc(db, 'tenders', tenderId, 'documents', docId));
  deleted += 1;
  return deleted;
}

async function permanentlyPurgeSingleTender(
  currentUid: string,
  workspaceOwnerId: string,
  tender: Pick<Tender, 'id' | 'ownerId'>,
  options?: { isAdmin?: boolean; canManageProducts?: boolean }
): Promise<{ deletedSubdocs: number; deletedPricingSheets: number }> {
  const tenderId = tender.id;
  const effectiveOwnerId = tender.ownerId || workspaceOwnerId;
  const isAdmin = Boolean(options?.isAdmin);
  let deletedSubdocs = 0;
  let deletedPricingSheets = 0;

  const docsCol = collection(db, 'tenders', tenderId, 'documents');
  const docsSnap = await getDocs(
    isAdmin ? docsCol : query(docsCol, ownerOrMemberFilter(currentUid, effectiveOwnerId))
  );
  for (const d of docsSnap.docs) {
    deletedSubdocs += await permanentlyPurgeTenderDoc(
      tenderId,
      d.id,
      currentUid,
      effectiveOwnerId,
      isAdmin
    );
  }

  try {
    const analysesCol = collection(db, 'tenders', tenderId, 'analyses');
    const analysesSnap = await getDocs(
      isAdmin ? analysesCol : query(analysesCol, ownerOrMemberFilter(currentUid, effectiveOwnerId))
    );
    if (!analysesSnap.empty) {
      deletedSubdocs += await deleteRefsInBatches(analysesSnap.docs.map((a) => a.ref));
    }
  } catch (err) {
    if (isQuotaExceededError(err)) throw err;
  }

  if (options?.canManageProducts || isAdmin) {
    try {
      const linkedProductsSnap = await getDocs(
        query(
          collection(db, 'bidProducts'),
          ownerOrMemberFilter(currentUid, effectiveOwnerId),
          where('tenderId', '==', tenderId)
        )
      );
      if (!linkedProductsSnap.empty) {
        await commitInChunks(
          linkedProductsSnap.docs.map((p) => ({
            ref: p.ref,
            data: {
              tenderId: '',
              tenderTrackingCode: '',
              updatedAt: serverTimestamp(),
            },
          }))
        );
      }
    } catch (prodErr) {
      if (isQuotaExceededError(prodErr)) {
        throw prodErr;
      }
      console.warn(
        '[DeleteTender] Bağlı ürün kartı bağlantısı temizlenemedi:',
        prodErr instanceof Error ? prodErr.message : String(prodErr)
      );
    }
  }

  try {
    const pricingRef = doc(db, 'tenderPricingSheets', `prc_${tenderId}`);
    const pricingSnap = await getDoc(pricingRef);
    if (pricingSnap.exists()) {
      await deleteDoc(pricingRef);
      deletedPricingSheets += 1;
    }
  } catch (err) {
    if (isQuotaExceededError(err)) throw err;
  }

  await deleteDoc(doc(db, 'tenders', tenderId));
  return { deletedSubdocs, deletedPricingSheets };
}

export async function deleteTender(
  currentUid: string,
  workspaceOwnerId: string,
  tender: Tender,
  options?: {
    canManageProducts?: boolean;
    actor?: ActorIdentity;
    memberIds?: string[];
    isAdmin?: boolean;
    permanent?: boolean;
  }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(tender, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan ihale kaydı silinemez.');
  }

  const tenderId = tender.id;
  const docsPath = `tenders/${tenderId}`;
  const actor = resolveActor(options?.actor);
  const effectiveOwnerId = tender.ownerId || workspaceOwnerId;
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || tender.memberIds);
  const canManageProducts = options?.canManageProducts ?? true;

  try {
    if (options?.permanent && options?.isAdmin) {
      await permanentlyPurgeSingleTender(currentUid, workspaceOwnerId, tender, {
        isAdmin: true,
        canManageProducts,
      });
      return;
    }

    const docsCol = collection(db, 'tenders', tenderId, 'documents');
    const docsSnap = await getDocs(
      options?.isAdmin
        ? docsCol
        : query(docsCol, ownerOrMemberFilter(currentUid, effectiveOwnerId))
    );
    const tenderDocs: TenderDocument[] = docsSnap.docs.map((d) => ({
      ...(d.data() as Omit<TenderDocument, 'id'>),
      id: d.id,
    }));

    if (!options?.isAdmin) {
      const foreignDoc = tenderDocs.find((d) => !isOwnRecord(d, currentUid));
      if (foreignDoc) {
        throw new Error(
          `Bu ihale dosyasında başka bir kullanıcı tarafından yüklenmiş doküman ("${foreignDoc.name}") bulunduğu için silinemez.`
        );
      }
    }

    for (const d of tenderDocs) {
      await deleteTenderDocument(currentUid, workspaceOwnerId, tenderId, d, {
        actor,
        parentTenderCode: tender.trackingCode,
        memberIds: members,
        isAdmin: options?.isAdmin,
        permanent: options?.permanent,
      });
    }

    if (canManageProducts || options?.isAdmin) {
      try {
        const linkedProductsSnap = await getDocs(
          query(
            collection(db, 'bidProducts'),
            ownerOrMemberFilter(currentUid, effectiveOwnerId),
            where('tenderId', '==', tenderId)
          )
        );
        if (!linkedProductsSnap.empty) {
          await commitInChunks(
            linkedProductsSnap.docs.map((p) => ({
              ref: p.ref,
              data: {
                tenderId: '',
                tenderTrackingCode: '',
                updatedAt: serverTimestamp(),
              },
            }))
          );
        }
      } catch (prodErr) {
        if (isQuotaExceededError(prodErr)) {
          throw prodErr;
        }
        console.warn(
          '[DeleteTender] Bağlı ürün kartı bağlantısı temizlenemedi:',
          prodErr instanceof Error ? prodErr.message : String(prodErr)
        );
      }
    }

    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: effectiveOwnerId,
      entityType: 'tender',
      originalId: tender.id,
      parentTenderId: tender.id,
      parentTenderCode: clampString(tender.trackingCode, 64),
      title: clampString(tender.title, 200) || 'İhale Kaydı',
      subtitle: clampString(
        `${tender.trackingCode} · ${tender.authority}`.trim(),
        200
      ),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? tender.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        tender.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(tender.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        trackingCode: tender.trackingCode,
        ikn: tender.ikn || '',
        title: tender.title,
        authority: tender.authority,
        tenderDate: tender.tenderDate,
        tenderTime: normalizeTenderTime(tender.tenderTime),
        location: tender.location || '',
        procurementType: tender.procurementType,
        estimatedAmount: tender.estimatedAmount || 0,
        bidBondAmount: tender.bidBondAmount || 0,
        currency: tender.currency,
        status: tender.status,
        notes: tender.notes || '',
        checklist: tender.checklist || { ...DEFAULT_CHECKLIST },
        winnerCompany: tender.winnerCompany || '',
        winningPrice: tender.winningPrice || 0,
        winningCurrency: tender.winningCurrency || '',
        lossReason: tender.lossReason || '',
        lossDetail: tender.lossDetail || '',
        resultDate: tender.resultDate || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'tenders', tenderId));
    await safeRecordAuditLog({
      ownerId: effectiveOwnerId,
      tenderId,
      entityType: 'tender',
      entityId: tenderId,
      entityTitle: clampString(`${tender.trackingCode} · ${tender.title}`, 200),
      action: 'delete',
      summary: `${actor.displayName} tarafından "${clampString(tender.title, 120)}" ihalesi geri dönüşüm kutusuna taşındı.`,
      changes: [
        {
          field: 'status',
          label: 'Son Durum',
          oldValue: STATUS_LABELS[tender.status] || tender.status,
          newValue: 'Geri Dönüşüm Kutusu',
        },
      ],
      actor,
      memberIds: members,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('başka bir kullanıcı')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, docsPath);
  }
}

// 3. Tender Documents
export function subscribeTenderDocuments(
  currentUid: string,
  workspaceOwnerId: string,
  tenderId: string,
  onData: (docs: TenderDocument[]) => void
) {
  const path = `tenders/${tenderId}/documents`;
  const q = query(
    collection(db, 'tenders', tenderId, 'documents'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: TenderDocument[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<TenderDocument, 'id'>),
        id: d.id,
      }));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function uploadTenderDocument(
  workspaceOwnerId: string,
  tenderId: string,
  file: File,
  category: TenderDocCategory,
  notes: string,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const docId = makeSafeId('doc');
  const path = `tenders/${tenderId}/documents/${docId}`;
  const { chunks, sha256, mimeType, sizeBytes } = await encodeFileToChunks(file);
  const members = buildMemberIds(workspaceOwnerId, memberIds);
  const creatorFields = buildCreatorFields(actor);

  try {
    await setDoc(doc(db, 'tenders', tenderId, 'documents', docId), {
      ownerId: workspaceOwnerId,
      tenderId,
      name: clampString(file.name, SCHEMA_LIMITS.DOC_NAME_MAX) || 'Belge',
      category,
      mimeType: clampString(mimeType, 120),
      sizeBytes,
      chunkCount: chunks.length,
      sha256,
      verified: false,
      notes: clampString(notes, SCHEMA_LIMITS.DOC_NOTES_MAX),
      memberIds: members,
      ...creatorFields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const batch = writeBatch(db);
    chunks.forEach((chunkData, index) => {
      const chunkId = `c_${index}`;
      const chunkRef = doc(
        db,
        'tenders',
        tenderId,
        'documents',
        docId,
        'chunks',
        chunkId
      );
      batch.set(chunkRef, {
        ownerId: workspaceOwnerId,
        docId,
        index,
        data: chunkData,
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
      });
    });
    await batch.commit();
    const resolvedActor = resolveActor(actor);
    await safeRecordAuditLog({
      ownerId: workspaceOwnerId,
      tenderId,
      entityType: 'tender_document',
      entityId: docId,
      entityTitle: clampString(file.name, 200) || 'Belge',
      action: 'doc_upload',
      summary: `${resolvedActor.displayName} tarafından "${clampString(file.name, 100)}" (${
        TENDER_DOC_CATEGORY_LABELS[category] || category
      }) yüklendi.`,
      changes: [
        {
          field: 'category',
          label: 'Belge Kategorisi',
          oldValue: '-',
          newValue: TENDER_DOC_CATEGORY_LABELS[category] || category,
        },
      ],
      actor: resolvedActor,
      memberIds: members,
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function toggleTenderDocVerified(
  tenderId: string,
  docId: string,
  verified: boolean,
  options?: {
    workspaceOwnerId?: string;
    docName?: string;
    actor?: ActorIdentity;
    memberIds?: string[];
  }
): Promise<void> {
  const path = `tenders/${tenderId}/documents/${docId}`;
  try {
    await updateDoc(doc(db, 'tenders', tenderId, 'documents', docId), {
      verified,
      updatedAt: serverTimestamp(),
    });
    if (options?.workspaceOwnerId) {
      const resolvedActor = resolveActor(options.actor);
      const docLabel = options.docName || 'İhale Dokümanı';
      await safeRecordAuditLog({
        ownerId: options.workspaceOwnerId,
        tenderId,
        entityType: 'tender_document',
        entityId: docId,
        entityTitle: clampString(docLabel, 200),
        action: 'doc_verify',
        summary: `${resolvedActor.displayName} tarafından "${clampString(docLabel, 100)}" ${
          verified ? 'onaylandı' : 'onayı kaldırıldı'
        }.`,
        changes: [
          {
            field: 'verified',
            label: 'Doğrulama Durumu',
            oldValue: verified ? 'Onaysız' : 'Onaylı',
            newValue: verified ? 'Onaylı' : 'Onaysız',
          },
        ],
        actor: resolvedActor,
        memberIds: options.memberIds,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTenderDocument(
  currentUid: string,
  workspaceOwnerId: string,
  tenderId: string,
  docMeta: TenderDocument,
  options?: {
    actor?: ActorIdentity;
    parentTenderCode?: string;
    memberIds?: string[];
    isAdmin?: boolean;
    permanent?: boolean;
  }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(docMeta, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından yüklenen doküman silinemez.');
  }

  const path = `tenders/${tenderId}/documents/${docMeta.id}`;
  const actor = resolveActor(options?.actor);
  const effectiveDocOwnerId = docMeta.ownerId || workspaceOwnerId;
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || docMeta.memberIds);

  try {
    if (options?.permanent && options?.isAdmin) {
      await permanentlyPurgeTenderDoc(
        tenderId,
        docMeta.id,
        currentUid,
        effectiveDocOwnerId,
        true
      );
      return;
    }

    const chunksCol = collection(db, 'tenders', tenderId, 'documents', docMeta.id, 'chunks');
    const chunksSnap = await getDocs(
      options?.isAdmin
        ? chunksCol
        : query(chunksCol, ownerOrMemberFilter(currentUid, effectiveDocOwnerId))
    );
    const orderedChunks = chunksSnap.docs
      .map((c) => ({ ref: c.ref, data: c.data() as { index: number; data: string } }))
      .sort((a, b) => a.data.index - b.data.index);

    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: effectiveDocOwnerId,
      entityType: 'tender_document',
      originalId: docMeta.id,
      parentTenderId: tenderId,
      parentTenderCode: clampString(options?.parentTenderCode || '', 64),
      title: clampString(docMeta.name, 200) || 'İhale Dokümanı',
      subtitle: clampString(
        TENDER_DOC_CATEGORY_LABELS[docMeta.category] || docMeta.category,
        200
      ),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? docMeta.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        docMeta.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(docMeta.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        name: docMeta.name,
        category: docMeta.category,
        mimeType: docMeta.mimeType,
        sizeBytes: docMeta.sizeBytes,
        chunkCount: orderedChunks.length,
        sha256: docMeta.sha256,
        verified: Boolean(docMeta.verified),
        notes: docMeta.notes || '',
      },
      chunkCount: orderedChunks.length,
      memberIds: members,
    });

    if (orderedChunks.length > 0) {
      const creatorFields = buildCreatorFields(actor);
      const copyBatch = writeBatch(db);
      orderedChunks.forEach((chunkItem, idx) => {
        const chunkRef = doc(db, 'recycleBin', trashId, 'chunks', `c_${idx}`);
        copyBatch.set(chunkRef, {
          ownerId: effectiveDocOwnerId,
          docId: trashId,
          index: chunkItem.data.index ?? idx,
          data: chunkItem.data.data,
          memberIds: members,
          ...creatorFields,
          createdAt: serverTimestamp(),
        });
      });
      await copyBatch.commit();

      await deleteRefsInBatches(orderedChunks.map((chunkItem) => chunkItem.ref));
    }

    await deleteDoc(doc(db, 'tenders', tenderId, 'documents', docMeta.id));
    await safeRecordAuditLog({
      ownerId: effectiveDocOwnerId,
      tenderId,
      entityType: 'tender_document',
      entityId: docMeta.id,
      entityTitle: clampString(docMeta.name, 200) || 'İhale Dokümanı',
      action: 'doc_delete',
      summary: `${actor.displayName} tarafından "${clampString(docMeta.name, 100)}" dokümanı silindi.`,
      changes: [
        {
          field: 'name',
          label: 'Silinen Doküman',
          oldValue: clampString(docMeta.name, 240),
          newValue: 'Geri Dönüşüm Kutusu',
        },
      ],
      actor,
      memberIds: members,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function downloadTenderDocumentBlob(
  currentUid: string,
  workspaceOwnerId: string,
  tenderId: string,
  docMeta: TenderDocument
): Promise<Blob> {
  const path = `tenders/${tenderId}/documents/${docMeta.id}/chunks`;
  const filter = ownerOrMemberFilter(currentUid, workspaceOwnerId);
  try {
    const q = query(
      collection(db, 'tenders', tenderId, 'documents', docMeta.id, 'chunks'),
      filter,
      orderBy('index', 'asc')
    );
    const snap = await getDocs(q);
    const ordered = snap.docs
      .map((d) => d.data() as { index: number; data: string })
      .sort((a, b) => a.index - b.index)
      .map((c) => c.data);
    return assembleChunksToBlob(ordered, docMeta.mimeType);
  } catch (error) {
    try {
      const q2 = query(
        collection(db, 'tenders', tenderId, 'documents', docMeta.id, 'chunks'),
        filter
      );
      const snap2 = await getDocs(q2);
      const ordered2 = snap2.docs
        .map((d) => d.data() as { index: number; data: string })
        .sort((a, b) => a.index - b.index)
        .map((c) => c.data);
      return assembleChunksToBlob(ordered2, docMeta.mimeType);
    } catch (innerErr) {
      handleFirestoreError(innerErr ?? error, OperationType.LIST, path);
    }
  }
}

// 4. Company Master Vault
export function subscribeCompanyVault(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (docs: CompanyVaultDocument[]) => void
) {
  const path = 'companyVault';
  const q = query(
    collection(db, 'companyVault'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: CompanyVaultDocument[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<CompanyVaultDocument, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function uploadCompanyVaultDocument(
  workspaceOwnerId: string,
  file: File,
  category: CompanyVaultCategory,
  expiryDate: string,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const docId = makeSafeId('cv');
  const path = `companyVault/${docId}`;
  const { chunks, sha256, mimeType, sizeBytes } = await encodeFileToChunks(file);
  const members = buildMemberIds(workspaceOwnerId, memberIds);
  const creatorFields = buildCreatorFields(actor);

  try {
    await setDoc(doc(db, 'companyVault', docId), {
      ownerId: workspaceOwnerId,
      name: clampString(file.name, SCHEMA_LIMITS.DOC_NAME_MAX) || 'Kurumsal Evrak',
      category,
      mimeType: clampString(mimeType, 120),
      sizeBytes,
      chunkCount: chunks.length,
      sha256,
      expiryDate: expiryDate || '',
      memberIds: members,
      ...creatorFields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const batch = writeBatch(db);
    chunks.forEach((chunkData, index) => {
      const chunkId = `c_${index}`;
      const chunkRef = doc(db, 'companyVault', docId, 'chunks', chunkId);
      batch.set(chunkRef, {
        ownerId: workspaceOwnerId,
        docId,
        index,
        data: chunkData,
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
      });
    });
    await batch.commit();
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCompanyVaultExpiry(
  docId: string,
  expiryDate: string
): Promise<void> {
  const path = `companyVault/${docId}`;
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test((expiryDate || '').trim())
    ? expiryDate.trim()
    : '';
  try {
    await updateDoc(doc(db, 'companyVault', docId), {
      expiryDate: cleanDate,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCompanyVaultDocument(
  currentUid: string,
  workspaceOwnerId: string,
  docMeta: CompanyVaultDocument,
  options?: {
    actor?: ActorIdentity;
    memberIds?: string[];
    isAdmin?: boolean;
  }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(docMeta, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından yüklenen kurumsal evrak silinemez.');
  }

  const path = `companyVault/${docMeta.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || docMeta.memberIds);

  try {
    const chunksSnap = await getDocs(
      query(
        collection(db, 'companyVault', docMeta.id, 'chunks'),
        ownerOrMemberFilter(currentUid, workspaceOwnerId)
      )
    );
    const orderedChunks = chunksSnap.docs
      .map((c) => ({ ref: c.ref, data: c.data() as { index: number; data: string } }))
      .sort((a, b) => a.data.index - b.data.index);

    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'company_vault',
      originalId: docMeta.id,
      parentTenderId: '',
      parentTenderCode: '',
      title: clampString(docMeta.name, 200) || 'Kurumsal Evrak',
      subtitle: clampString(
        COMPANY_VAULT_CATEGORY_LABELS[docMeta.category] || docMeta.category,
        200
      ),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? docMeta.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        docMeta.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(docMeta.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        name: docMeta.name,
        category: docMeta.category,
        mimeType: docMeta.mimeType,
        sizeBytes: docMeta.sizeBytes,
        chunkCount: orderedChunks.length,
        sha256: docMeta.sha256,
        expiryDate: docMeta.expiryDate || '',
      },
      chunkCount: orderedChunks.length,
      memberIds: members,
    });

    if (orderedChunks.length > 0) {
      const creatorFields = buildCreatorFields(actor);
      const copyBatch = writeBatch(db);
      orderedChunks.forEach((chunkItem, idx) => {
        const chunkRef = doc(db, 'recycleBin', trashId, 'chunks', `c_${idx}`);
        copyBatch.set(chunkRef, {
          ownerId: workspaceOwnerId,
          docId: trashId,
          index: chunkItem.data.index ?? idx,
          data: chunkItem.data.data,
          memberIds: members,
          ...creatorFields,
          createdAt: serverTimestamp(),
        });
      });
      await copyBatch.commit();

      const delBatch = writeBatch(db);
      orderedChunks.forEach((chunkItem) => delBatch.delete(chunkItem.ref));
      await delBatch.commit();
    }

    await deleteDoc(doc(db, 'companyVault', docMeta.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function downloadCompanyVaultBlob(
  currentUid: string,
  workspaceOwnerId: string,
  docMeta: CompanyVaultDocument
): Promise<Blob> {
  const path = `companyVault/${docMeta.id}/chunks`;
  try {
    const q = query(
      collection(db, 'companyVault', docMeta.id, 'chunks'),
      ownerOrMemberFilter(currentUid, workspaceOwnerId)
    );
    const snap = await getDocs(q);
    const ordered = snap.docs
      .map((d) => d.data() as { index: number; data: string })
      .sort((a, b) => a.index - b.index)
      .map((c) => c.data);
    return assembleChunksToBlob(ordered, docMeta.mimeType);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// 5. Bid Products (Teklif Verilen Ürün Kartları)
export type BidProductInput = Omit<
  BidProduct,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

export function subscribeBidProducts(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: BidProduct[]) => void
) {
  const path = 'bidProducts';
  const q = query(
    collection(db, 'bidProducts'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: BidProduct[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<BidProduct, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const cmp = (b.quotedDate || '').localeCompare(a.quotedDate || '');
        if (cmp !== 0) return cmp;
        return a.materialName.localeCompare(b.materialName, 'tr');
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function fetchWorkspaceBidProducts(
  currentUid: string,
  workspaceOwnerId: string
): Promise<BidProduct[]> {
  const path = 'bidProducts';
  try {
    const q = query(
      collection(db, 'bidProducts'),
      ownerOrMemberFilter(currentUid, workspaceOwnerId)
    );
    const snap = await getDocs(q);
    const items: BidProduct[] = snap.docs.map((d) => ({
      ...(d.data() as Omit<BidProduct, 'id'>),
      id: d.id,
    }));
    items.sort((a, b) => {
      const aDate = a.priceDate || a.purchaseDate || a.quotedDate || '';
      const bDate = b.priceDate || b.purchaseDate || b.quotedDate || '';
      const cmp = bDate.localeCompare(aDate);
      if (cmp !== 0) return cmp;
      return a.materialName.localeCompare(b.materialName, 'tr');
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createBidProduct(
  workspaceOwnerId: string,
  input: BidProductInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const productId = makeSafeId('prd');
  const path = `bidProducts/${productId}`;
  const payload = {
    ownerId: workspaceOwnerId,
    tenderId: clampString(input.tenderId, 128),
    tenderTrackingCode: clampString(
      input.tenderTrackingCode,
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    stockNumber: clampString(input.stockNumber, SCHEMA_LIMITS.STOCK_NUMBER_MAX),
    partNumber: clampString(input.partNumber, SCHEMA_LIMITS.PART_NUMBER_MAX),
    materialName: clampString(input.materialName, SCHEMA_LIMITS.MATERIAL_NAME_MAX),
    supplierCompany: clampString(
      input.supplierCompany,
      SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX
    ),
    priceDate: clampString(input.priceDate, 10),
    offeredSalePrice: Math.max(0, Number(input.offeredSalePrice) || 0),
    currency: input.currency,
    purchaseDate: clampString(input.purchaseDate, 10),
    quotedDate: clampString(input.quotedDate, 10),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    ...buildCreatorFields(actor),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'bidProducts', productId), payload);
    return productId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBidProduct(
  productId: string,
  input: BidProductInput
): Promise<void> {
  const path = `bidProducts/${productId}`;
  const payload = {
    tenderId: clampString(input.tenderId, 128),
    tenderTrackingCode: clampString(
      input.tenderTrackingCode,
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    stockNumber: clampString(input.stockNumber, SCHEMA_LIMITS.STOCK_NUMBER_MAX),
    partNumber: clampString(input.partNumber, SCHEMA_LIMITS.PART_NUMBER_MAX),
    materialName: clampString(input.materialName, SCHEMA_LIMITS.MATERIAL_NAME_MAX),
    supplierCompany: clampString(
      input.supplierCompany,
      SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX
    ),
    priceDate: clampString(input.priceDate, 10),
    offeredSalePrice: Math.max(0, Number(input.offeredSalePrice) || 0),
    currency: input.currency,
    purchaseDate: clampString(input.purchaseDate, 10),
    quotedDate: clampString(input.quotedDate, 10),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'bidProducts', productId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBidProduct(
  currentUid: string,
  workspaceOwnerId: string,
  product: BidProduct,
  options?: {
    actor?: ActorIdentity;
    memberIds?: string[];
    isAdmin?: boolean;
  }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(product, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan ürün kartı silinemez.');
  }

  const path = `bidProducts/${product.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || product.memberIds);

  try {
    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'bid_product',
      originalId: product.id,
      parentTenderId: product.tenderId || '',
      parentTenderCode: clampString(product.tenderTrackingCode || '', 64),
      title: clampString(product.materialName, 200) || 'Ürün Kartı',
      subtitle: clampString(
        `${product.supplierCompany}${product.stockNumber ? ` · Stok: ${product.stockNumber}` : ''}`,
        200
      ),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? product.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        product.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(product.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        tenderId: product.tenderId || '',
        tenderTrackingCode: product.tenderTrackingCode || '',
        stockNumber: product.stockNumber || '',
        partNumber: product.partNumber || '',
        materialName: product.materialName,
        supplierCompany: product.supplierCompany,
        priceDate: product.priceDate || '',
        offeredSalePrice: product.offeredSalePrice || 0,
        currency: product.currency || 'TRY',
        purchaseDate: product.purchaseDate || '',
        quotedDate: product.quotedDate || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'bidProducts', product.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5B. Ön Muhasebe — Cari Firmalar (Accounting Companies)
export type AccountingCompanyInput = Omit<
  AccountingCompany,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

export function subscribeAccountingCompanies(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: AccountingCompany[]) => void
) {
  const path = 'accountingCompanies';
  const q = query(
    collection(db, 'accountingCompanies'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(400)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AccountingCompany[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<AccountingCompany, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function createAccountingCompany(
  workspaceOwnerId: string,
  input: AccountingCompanyInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const companyId = makeSafeId('car');
  const path = `accountingCompanies/${companyId}`;
  const payload = {
    ownerId: workspaceOwnerId,
    name: clampString(input.name, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Cari Firma',
    companyType: input.companyType,
    taxOffice: clampString(input.taxOffice, SCHEMA_LIMITS.TAX_OFFICE_MAX),
    taxNumber: clampString(input.taxNumber, SCHEMA_LIMITS.TAX_NUMBER_MAX),
    contactPerson: clampString(input.contactPerson, SCHEMA_LIMITS.PERSON_MAX),
    phone: clampString(input.phone, SCHEMA_LIMITS.PHONE_MAX),
    email: clampString(input.email, SCHEMA_LIMITS.EMAIL_MAX),
    address: clampString(input.address, SCHEMA_LIMITS.ADDRESS_MAX),
    iban: clampString(input.iban, SCHEMA_LIMITS.IBAN_MAX),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    ...buildCreatorFields(actor),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'accountingCompanies', companyId), payload);
    return companyId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAccountingCompany(
  companyId: string,
  input: AccountingCompanyInput
): Promise<void> {
  const path = `accountingCompanies/${companyId}`;
  const payload = {
    name: clampString(input.name, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Cari Firma',
    companyType: input.companyType,
    taxOffice: clampString(input.taxOffice, SCHEMA_LIMITS.TAX_OFFICE_MAX),
    taxNumber: clampString(input.taxNumber, SCHEMA_LIMITS.TAX_NUMBER_MAX),
    contactPerson: clampString(input.contactPerson, SCHEMA_LIMITS.PERSON_MAX),
    phone: clampString(input.phone, SCHEMA_LIMITS.PHONE_MAX),
    email: clampString(input.email, SCHEMA_LIMITS.EMAIL_MAX),
    address: clampString(input.address, SCHEMA_LIMITS.ADDRESS_MAX),
    iban: clampString(input.iban, SCHEMA_LIMITS.IBAN_MAX),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'accountingCompanies', companyId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAccountingCompany(
  currentUid: string,
  workspaceOwnerId: string,
  company: AccountingCompany,
  options?: {
    actor?: ActorIdentity;
    memberIds?: string[];
    isAdmin?: boolean;
  }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(company, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan cari firma kartı silinemez.');
  }

  const path = `accountingCompanies/${company.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || company.memberIds);

  try {
    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'accounting_company',
      originalId: company.id,
      parentTenderId: '',
      parentTenderCode: '',
      title: clampString(company.name, 200) || 'Cari Firma',
      subtitle: clampString(
        `${company.taxOffice ? `${company.taxOffice}` : 'Cari Kart'}${company.taxNumber ? ` · VKN: ${company.taxNumber}` : ''}`,
        200
      ),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? company.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        company.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(company.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        name: company.name,
        companyType: company.companyType,
        taxOffice: company.taxOffice || '',
        taxNumber: company.taxNumber || '',
        contactPerson: company.contactPerson || '',
        phone: company.phone || '',
        email: company.email || '',
        address: company.address || '',
        iban: company.iban || '',
        notes: company.notes || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'accountingCompanies', company.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5C. Ön Muhasebe — İşlemler, Faturalar, Tahsilat & Giderler (Accounting Entries)
export type AccountingEntryInput = Omit<
  AccountingEntry,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

export function subscribeAccountingEntries(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: AccountingEntry[]) => void
) {
  const path = 'accountingEntries';
  const q = query(
    collection(db, 'accountingEntries'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AccountingEntry[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<AccountingEntry, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const cmp = (b.entryDate || '').localeCompare(a.entryDate || '');
        if (cmp !== 0) return cmp;
        return a.companyName.localeCompare(b.companyName, 'tr');
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function sanitizeAccountingCategory(
  category?: string,
  entryType?: AccountingEntryType
): AccountingEntryCategory {
  if (category && category in ACCOUNTING_ENTRY_CATEGORY_LABELS) {
    return category as AccountingEntryCategory;
  }
  if (entryType === 'satis_faturasi' || entryType === 'tahsilat') return 'satis_hakedis';
  if (entryType === 'alis_faturasi') return 'mal_alimi';
  if (entryType === 'gider') return 'ofis_genel';
  return 'diger';
}

export async function createAccountingEntry(
  workspaceOwnerId: string,
  input: AccountingEntryInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const entryId = makeSafeId('muh');
  const path = `accountingEntries/${entryId}`;
  const qty = Math.max(0, Number(input.quantity) || 0);
  const unitPrice = Math.max(0, Number(input.unitPrice) || 0);
  const vatRate = Math.max(0, Math.min(100, Number(input.vatRate) || 0));
  const subtotalAmount = Math.max(0, Number(input.subtotalAmount) || 0);
  const vatAmount = Math.max(0, Number(input.vatAmount) || 0);
  const totalAmount = Math.max(0, Number(input.totalAmount) || 0);
  const paidAmount = Math.max(0, Number(input.paidAmount) || 0);

  const payload = {
    ownerId: workspaceOwnerId,
    entryType: input.entryType,
    category: sanitizeAccountingCategory(input.category, input.entryType),
    accountId: normalizeOptionalDocId(input.accountId),
    accountName: clampString(input.accountName || '', SCHEMA_LIMITS.ACCOUNT_NAME_MAX),
    companyId: clampString(input.companyId, 128),
    companyName:
      clampString(input.companyName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Firma',
    invoiceNo: clampString(input.invoiceNo, SCHEMA_LIMITS.INVOICE_NO_MAX),
    title:
      clampString(input.title, SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Muhasebe Kaydı',
    stockNumber: clampString(input.stockNumber, SCHEMA_LIMITS.STOCK_NUMBER_MAX),
    partNumber: clampString(input.partNumber, SCHEMA_LIMITS.PART_NUMBER_MAX),
    quantity: qty,
    unit: clampString(input.unit, SCHEMA_LIMITS.UNIT_MAX) || 'Adet',
    unitPrice,
    vatRate,
    subtotalAmount,
    vatAmount,
    totalAmount,
    paidAmount,
    currency: input.currency,
    entryDate: clampString(input.entryDate, 10) || getTodayDateStr(),
    dueDate: clampString(input.dueDate, 10),
    paymentMethod: input.paymentMethod,
    paymentStatus: input.paymentStatus,
    tenderId: clampString(input.tenderId, 128),
    tenderTrackingCode: clampString(
      input.tenderTrackingCode,
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    ...buildCreatorFields(actor),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'accountingEntries', entryId), payload);
    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAccountingEntry(
  entryId: string,
  input: AccountingEntryInput
): Promise<void> {
  const path = `accountingEntries/${entryId}`;
  const qty = Math.max(0, Number(input.quantity) || 0);
  const unitPrice = Math.max(0, Number(input.unitPrice) || 0);
  const vatRate = Math.max(0, Math.min(100, Number(input.vatRate) || 0));
  const subtotalAmount = Math.max(0, Number(input.subtotalAmount) || 0);
  const vatAmount = Math.max(0, Number(input.vatAmount) || 0);
  const totalAmount = Math.max(0, Number(input.totalAmount) || 0);
  const paidAmount = Math.max(0, Number(input.paidAmount) || 0);

  const payload = {
    entryType: input.entryType,
    category: sanitizeAccountingCategory(input.category, input.entryType),
    accountId: normalizeOptionalDocId(input.accountId),
    accountName: clampString(input.accountName || '', SCHEMA_LIMITS.ACCOUNT_NAME_MAX),
    companyId: clampString(input.companyId, 128),
    companyName:
      clampString(input.companyName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Firma',
    invoiceNo: clampString(input.invoiceNo, SCHEMA_LIMITS.INVOICE_NO_MAX),
    title:
      clampString(input.title, SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Muhasebe Kaydı',
    stockNumber: clampString(input.stockNumber, SCHEMA_LIMITS.STOCK_NUMBER_MAX),
    partNumber: clampString(input.partNumber, SCHEMA_LIMITS.PART_NUMBER_MAX),
    quantity: qty,
    unit: clampString(input.unit, SCHEMA_LIMITS.UNIT_MAX) || 'Adet',
    unitPrice,
    vatRate,
    subtotalAmount,
    vatAmount,
    totalAmount,
    paidAmount,
    currency: input.currency,
    entryDate: clampString(input.entryDate, 10) || getTodayDateStr(),
    dueDate: clampString(input.dueDate, 10),
    paymentMethod: input.paymentMethod,
    paymentStatus: input.paymentStatus,
    tenderId: clampString(input.tenderId, 128),
    tenderTrackingCode: clampString(
      input.tenderTrackingCode,
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'accountingEntries', entryId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateAccountingEntryPayment(
  entryId: string,
  paymentStatus: AccountingPaymentStatus,
  paidAmount: number,
  paymentMethod: AccountingPaymentMethod,
  account?: { accountId?: string; accountName?: string }
): Promise<void> {
  const path = `accountingEntries/${entryId}`;
  const patch: Record<string, unknown> = {
    paymentStatus,
    paidAmount: Math.max(0, Number(paidAmount) || 0),
    paymentMethod,
    updatedAt: serverTimestamp(),
  };
  if (account) {
    patch.accountId = normalizeOptionalDocId(account.accountId);
    patch.accountName = clampString(account.accountName || '', SCHEMA_LIMITS.ACCOUNT_NAME_MAX);
  }
  try {
    await updateDoc(doc(db, 'accountingEntries', entryId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAccountingEntry(
  currentUid: string,
  workspaceOwnerId: string,
  entry: AccountingEntry,
  options?: {
    actor?: ActorIdentity;
    memberIds?: string[];
    isAdmin?: boolean;
  }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(entry, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan muhasebe kaydı silinemez.');
  }

  const path = `accountingEntries/${entry.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || entry.memberIds);

  try {
    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'accounting_entry',
      originalId: entry.id,
      parentTenderId: entry.tenderId || '',
      parentTenderCode: clampString(entry.tenderTrackingCode || '', 64),
      title: clampString(entry.title, 200) || 'Ön Muhasebe Kaydı',
      subtitle: clampString(
        `${entry.companyName}${entry.invoiceNo ? ` · Belge: ${entry.invoiceNo}` : ''}`,
        200
      ),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? entry.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        entry.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(entry.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        entryType: entry.entryType,
        category: entry.category || '',
        accountId: entry.accountId || '',
        accountName: entry.accountName || '',
        companyId: entry.companyId || '',
        companyName: entry.companyName,
        invoiceNo: entry.invoiceNo || '',
        title: entry.title,
        stockNumber: entry.stockNumber || '',
        partNumber: entry.partNumber || '',
        quantity: entry.quantity || 0,
        unit: entry.unit || 'Adet',
        unitPrice: entry.unitPrice || 0,
        vatRate: entry.vatRate || 0,
        subtotalAmount: entry.subtotalAmount || 0,
        vatAmount: entry.vatAmount || 0,
        totalAmount: entry.totalAmount || 0,
        paidAmount: entry.paidAmount || 0,
        currency: entry.currency || 'TRY',
        entryDate: entry.entryDate || getTodayDateStr(),
        dueDate: entry.dueDate || '',
        paymentMethod: entry.paymentMethod || 'banka_havale',
        paymentStatus: entry.paymentStatus || 'bekliyor',
        tenderId: entry.tenderId || '',
        tenderTrackingCode: entry.tenderTrackingCode || '',
        notes: entry.notes || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'accountingEntries', entry.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5D. Ön Muhasebe — Çek Takibi (Accounting Cheques)
export type AccountingChequeInput = Omit<
  AccountingCheque,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

export function subscribeAccountingCheques(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: AccountingCheque[]) => void
) {
  const path = 'accountingCheques';
  const q = query(
    collection(db, 'accountingCheques'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AccountingCheque[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<AccountingCheque, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const cmp = (a.dueDate || '').localeCompare(b.dueDate || '');
        if (cmp !== 0) return cmp;
        return a.companyName.localeCompare(b.companyName, 'tr');
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function createAccountingCheque(
  workspaceOwnerId: string,
  input: AccountingChequeInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const chequeId = makeSafeId('cek');
  const path = `accountingCheques/${chequeId}`;
  const payload = {
    ownerId: workspaceOwnerId,
    direction: input.direction,
    chequeNo: clampString(input.chequeNo, SCHEMA_LIMITS.CHEQUE_NO_MAX) || 'CEK-01',
    bankName: clampString(input.bankName, SCHEMA_LIMITS.BANK_NAME_MAX) || 'Banka',
    branchName: clampString(input.branchName, SCHEMA_LIMITS.BRANCH_NAME_MAX),
    drawerName: clampString(input.drawerName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX),
    companyId: clampString(input.companyId, 128),
    companyName:
      clampString(input.companyName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Firma',
    endorsedTo: clampString(input.endorsedTo, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX),
    issueDate: clampString(input.issueDate, 10),
    dueDate: clampString(input.dueDate, 10) || getTodayDateStr(),
    amount: Math.max(0, Number(input.amount) || 0),
    currency: input.currency,
    status: input.status,
    tenderId: clampString(input.tenderId, 128),
    tenderTrackingCode: clampString(
      input.tenderTrackingCode,
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    ...buildCreatorFields(actor),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'accountingCheques', chequeId), payload);
    return chequeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAccountingCheque(
  chequeId: string,
  input: AccountingChequeInput
): Promise<void> {
  const path = `accountingCheques/${chequeId}`;
  const payload = {
    direction: input.direction,
    chequeNo: clampString(input.chequeNo, SCHEMA_LIMITS.CHEQUE_NO_MAX) || 'CEK-01',
    bankName: clampString(input.bankName, SCHEMA_LIMITS.BANK_NAME_MAX) || 'Banka',
    branchName: clampString(input.branchName, SCHEMA_LIMITS.BRANCH_NAME_MAX),
    drawerName: clampString(input.drawerName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX),
    companyId: clampString(input.companyId, 128),
    companyName:
      clampString(input.companyName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Firma',
    endorsedTo: clampString(input.endorsedTo, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX),
    issueDate: clampString(input.issueDate, 10),
    dueDate: clampString(input.dueDate, 10) || getTodayDateStr(),
    amount: Math.max(0, Number(input.amount) || 0),
    currency: input.currency,
    status: input.status,
    tenderId: clampString(input.tenderId, 128),
    tenderTrackingCode: clampString(
      input.tenderTrackingCode,
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'accountingCheques', chequeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateAccountingChequeStatus(
  chequeId: string,
  status: AccountingChequeStatus,
  endorsedTo = ''
): Promise<void> {
  const path = `accountingCheques/${chequeId}`;
  try {
    await updateDoc(doc(db, 'accountingCheques', chequeId), {
      status,
      endorsedTo: clampString(endorsedTo, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAccountingCheque(
  currentUid: string,
  workspaceOwnerId: string,
  cheque: AccountingCheque,
  options?: {
    actor?: ActorIdentity;
    memberIds?: string[];
    isAdmin?: boolean;
  }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(cheque, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan çek kaydı silinemez.');
  }

  const path = `accountingCheques/${cheque.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || cheque.memberIds);

  try {
    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'accounting_cheque',
      originalId: cheque.id,
      parentTenderId: cheque.tenderId || '',
      parentTenderCode: clampString(cheque.tenderTrackingCode || '', 64),
      title: clampString(`${cheque.bankName} · Çek No: ${cheque.chequeNo}`, 200) || 'Çek Kaydı',
      subtitle: clampString(
        `${cheque.direction === 'alinan' ? 'Alınan Çek' : 'Verilen Çek'} · ${cheque.companyName}`,
        200
      ),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? cheque.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        cheque.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(cheque.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        direction: cheque.direction,
        chequeNo: cheque.chequeNo,
        bankName: cheque.bankName,
        branchName: cheque.branchName || '',
        drawerName: cheque.drawerName || '',
        companyId: cheque.companyId || '',
        companyName: cheque.companyName,
        endorsedTo: cheque.endorsedTo || '',
        issueDate: cheque.issueDate || '',
        dueDate: cheque.dueDate,
        amount: cheque.amount || 0,
        currency: cheque.currency || 'TRY',
        status: cheque.status || 'portfoyde',
        tenderId: cheque.tenderId || '',
        tenderTrackingCode: cheque.tenderTrackingCode || '',
        notes: cheque.notes || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'accountingCheques', cheque.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5D-2. Ön Muhasebe — Kasa, Banka, Kredi Kartı & POS Hesapları (Accounting Accounts)
export type AccountingAccountInput = Omit<
  AccountingAccount,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

export function subscribeAccountingAccounts(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: AccountingAccount[]) => void
) {
  const path = 'accountingAccounts';
  const q = query(
    collection(db, 'accountingAccounts'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AccountingAccount[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<AccountingAccount, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return a.name.localeCompare(b.name, 'tr');
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function createAccountingAccount(
  workspaceOwnerId: string,
  input: AccountingAccountInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const accountId = makeSafeId('hes');
  const path = `accountingAccounts/${accountId}`;
  const openingBalance = Number(input.openingBalance) || 0;
  const payload = {
    ownerId: workspaceOwnerId,
    name: clampString(input.name, SCHEMA_LIMITS.ACCOUNT_NAME_MAX) || 'Ana Kasa',
    accountType: input.accountType,
    currency: input.currency,
    openingBalance,
    creditLimit: Math.max(0, Number(input.creditLimit) || 0),
    bankName: clampString(input.bankName, SCHEMA_LIMITS.BANK_NAME_MAX),
    iban: clampString(input.iban, SCHEMA_LIMITS.IBAN_MAX),
    isDefault: Boolean(input.isDefault),
    lastCountedBalance: Number(input.lastCountedBalance ?? openingBalance) || 0,
    lastCountedAt: clampString(input.lastCountedAt, 10),
    lastCountDiff: Number(input.lastCountDiff) || 0,
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    ...buildCreatorFields(actor),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'accountingAccounts', accountId), payload);
    return accountId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAccountingAccount(
  accountId: string,
  input: AccountingAccountInput
): Promise<void> {
  const path = `accountingAccounts/${accountId}`;
  const payload = {
    name: clampString(input.name, SCHEMA_LIMITS.ACCOUNT_NAME_MAX) || 'Hesap',
    accountType: input.accountType,
    currency: input.currency,
    openingBalance: Number(input.openingBalance) || 0,
    creditLimit: Math.max(0, Number(input.creditLimit) || 0),
    bankName: clampString(input.bankName, SCHEMA_LIMITS.BANK_NAME_MAX),
    iban: clampString(input.iban, SCHEMA_LIMITS.IBAN_MAX),
    isDefault: Boolean(input.isDefault),
    lastCountedBalance: Number(input.lastCountedBalance) || 0,
    lastCountedAt: clampString(input.lastCountedAt, 10),
    lastCountDiff: Number(input.lastCountDiff) || 0,
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'accountingAccounts', accountId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reconcileAccountingAccount(
  accountId: string,
  countedBalance: number,
  expectedBalance: number,
  reconcileDate: string,
  notes?: string
): Promise<void> {
  const path = `accountingAccounts/${accountId}`;
  const diff = Number((countedBalance - expectedBalance).toFixed(2));
  const patch: Record<string, unknown> = {
    lastCountedBalance: Number(countedBalance) || 0,
    lastCountedAt: clampString(reconcileDate, 10) || getTodayDateStr(),
    lastCountDiff: diff,
    updatedAt: serverTimestamp(),
  };
  if (typeof notes === 'string') {
    patch.notes = clampString(notes, SCHEMA_LIMITS.NOTES_MAX);
  }
  try {
    await updateDoc(doc(db, 'accountingAccounts', accountId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAccountingAccount(
  currentUid: string,
  workspaceOwnerId: string,
  account: AccountingAccount,
  options?: { actor?: ActorIdentity; memberIds?: string[]; isAdmin?: boolean }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(account, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan hesap kartı silinemez.');
  }

  const path = `accountingAccounts/${account.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || account.memberIds);

  try {
    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'accounting_account',
      originalId: account.id,
      parentTenderId: '',
      parentTenderCode: '',
      title: clampString(account.name, 200) || 'Kasa / Banka Hesabı',
      subtitle: clampString(`${account.accountType} · ${account.currency}`, 200),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? account.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        account.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(account.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        name: account.name,
        accountType: account.accountType,
        currency: account.currency,
        openingBalance: account.openingBalance || 0,
        creditLimit: account.creditLimit || 0,
        bankName: account.bankName || '',
        iban: account.iban || '',
        isDefault: Boolean(account.isDefault),
        lastCountedBalance: account.lastCountedBalance || 0,
        lastCountedAt: account.lastCountedAt || '',
        lastCountDiff: account.lastCountDiff || 0,
        notes: account.notes || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'accountingAccounts', account.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5D-3. Ön Muhasebe — Hesaplar Arası Virman (Accounting Transfers)
export type AccountingTransferInput = Omit<
  AccountingTransfer,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

export function subscribeAccountingTransfers(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: AccountingTransfer[]) => void
) {
  const path = 'accountingTransfers';
  const q = query(
    collection(db, 'accountingTransfers'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AccountingTransfer[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<AccountingTransfer, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => (b.transferDate || '').localeCompare(a.transferDate || ''));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function createAccountingTransfer(
  workspaceOwnerId: string,
  input: AccountingTransferInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const transferId = makeSafeId('vrm');
  const path = `accountingTransfers/${transferId}`;
  const fromId = normalizeOptionalDocId(input.fromAccountId);
  const toId = normalizeOptionalDocId(input.toAccountId);
  if (!fromId || !toId || fromId === toId) {
    throw new Error('Virman için kaynak ve hedef hesaplar farklı ve geçerli olmalıdır.');
  }
  const amount = Math.max(0.01, Number(input.amount) || 0);
  const feeAmount = Math.max(0, Number(input.feeAmount) || 0);

  const payload = {
    ownerId: workspaceOwnerId,
    fromAccountId: fromId,
    fromAccountName: clampString(input.fromAccountName, SCHEMA_LIMITS.ACCOUNT_NAME_MAX) || 'Kaynak',
    toAccountId: toId,
    toAccountName: clampString(input.toAccountName, SCHEMA_LIMITS.ACCOUNT_NAME_MAX) || 'Hedef',
    amount,
    feeAmount,
    currency: input.currency,
    transferDate: clampString(input.transferDate, 10) || getTodayDateStr(),
    description: clampString(input.description, 200),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    ...buildCreatorFields(actor),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'accountingTransfers', transferId), payload);
    return transferId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAccountingTransfer(
  currentUid: string,
  workspaceOwnerId: string,
  transfer: AccountingTransfer,
  options?: { actor?: ActorIdentity; memberIds?: string[]; isAdmin?: boolean }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(transfer, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan virman kaydı silinemez.');
  }

  const path = `accountingTransfers/${transfer.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || transfer.memberIds);

  try {
    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'accounting_transfer',
      originalId: transfer.id,
      parentTenderId: '',
      parentTenderCode: '',
      title: clampString(`${transfer.fromAccountName} → ${transfer.toAccountName}`, 200) || 'Virman',
      subtitle: clampString(`${transfer.amount} ${transfer.currency} · ${transfer.transferDate}`, 200),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? transfer.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        transfer.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(transfer.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        fromAccountId: transfer.fromAccountId,
        fromAccountName: transfer.fromAccountName,
        toAccountId: transfer.toAccountId,
        toAccountName: transfer.toAccountName,
        amount: transfer.amount,
        feeAmount: transfer.feeAmount || 0,
        currency: transfer.currency,
        transferDate: transfer.transferDate,
        description: transfer.description || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'accountingTransfers', transfer.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5D-4. Ön Muhasebe — Düzenli Giderler, Gelirler & Taksitler (Accounting Recurring)
export type AccountingRecurringInput = Omit<
  AccountingRecurring,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

export function subscribeAccountingRecurring(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: AccountingRecurring[]) => void
) {
  const path = 'accountingRecurring';
  const q = query(
    collection(db, 'accountingRecurring'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AccountingRecurring[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<AccountingRecurring, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => (a.nextDueDate || '').localeCompare(b.nextDueDate || ''));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function createAccountingRecurring(
  workspaceOwnerId: string,
  input: AccountingRecurringInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const recurringId = makeSafeId('dzn');
  const path = `accountingRecurring/${recurringId}`;
  const payload = {
    ownerId: workspaceOwnerId,
    direction: input.direction,
    title: clampString(input.title, SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Düzenli İşlem',
    category: sanitizeAccountingCategory(input.category),
    companyId: normalizeOptionalDocId(input.companyId),
    companyName:
      clampString(input.companyName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Genel Kurum / Firma',
    accountId: normalizeOptionalDocId(input.accountId),
    accountName: clampString(input.accountName, SCHEMA_LIMITS.ACCOUNT_NAME_MAX),
    amount: Math.max(0, Number(input.amount) || 0),
    vatRate: Math.max(0, Math.min(100, Number(input.vatRate) || 0)),
    currency: input.currency,
    frequency: input.frequency,
    nextDueDate: clampString(input.nextDueDate, 10) || getTodayDateStr(),
    lastPaidDate: clampString(input.lastPaidDate, 10),
    remainingInstallments: Math.max(0, Math.floor(Number(input.remainingInstallments) || 0)),
    paymentMethod: input.paymentMethod,
    isActive: Boolean(input.isActive),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    ...buildCreatorFields(actor),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'accountingRecurring', recurringId), payload);
    return recurringId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAccountingRecurring(
  recurringId: string,
  input: AccountingRecurringInput
): Promise<void> {
  const path = `accountingRecurring/${recurringId}`;
  const payload = {
    direction: input.direction,
    title: clampString(input.title, SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Düzenli İşlem',
    category: sanitizeAccountingCategory(input.category),
    companyId: normalizeOptionalDocId(input.companyId),
    companyName:
      clampString(input.companyName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Genel Kurum / Firma',
    accountId: normalizeOptionalDocId(input.accountId),
    accountName: clampString(input.accountName, SCHEMA_LIMITS.ACCOUNT_NAME_MAX),
    amount: Math.max(0, Number(input.amount) || 0),
    vatRate: Math.max(0, Math.min(100, Number(input.vatRate) || 0)),
    currency: input.currency,
    frequency: input.frequency,
    nextDueDate: clampString(input.nextDueDate, 10) || getTodayDateStr(),
    lastPaidDate: clampString(input.lastPaidDate, 10),
    remainingInstallments: Math.max(0, Math.floor(Number(input.remainingInstallments) || 0)),
    paymentMethod: input.paymentMethod,
    isActive: Boolean(input.isActive),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'accountingRecurring', recurringId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function processAccountingRecurringPayment(
  workspaceOwnerId: string,
  recurring: AccountingRecurring,
  paidDate: string,
  overrideAccount?: { accountId?: string; accountName?: string },
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const vatRate = Math.max(0, Math.min(100, Number(recurring.vatRate) || 0));
  const totalAmount = Math.max(0, Number(recurring.amount) || 0);
  const subtotalAmount =
    vatRate > 0 ? Number((totalAmount / (1 + vatRate / 100)).toFixed(2)) : totalAmount;
  const vatAmount = Number((totalAmount - subtotalAmount).toFixed(2));
  const resolvedAccountId = overrideAccount?.accountId ?? recurring.accountId ?? '';
  const resolvedAccountName = overrideAccount?.accountName ?? recurring.accountName ?? '';

  const entryId = await createAccountingEntry(
    workspaceOwnerId,
    {
      entryType: recurring.direction === 'gelir' ? 'tahsilat' : 'gider',
      category: recurring.category,
      accountId: resolvedAccountId,
      accountName: resolvedAccountName,
      companyId: recurring.companyId || '',
      companyName: recurring.companyName || 'Genel Kurum / Firma',
      invoiceNo: '',
      title: recurring.title,
      stockNumber: '',
      partNumber: '',
      quantity: 1,
      unit: 'Dönem',
      unitPrice: subtotalAmount,
      vatRate,
      subtotalAmount,
      vatAmount,
      totalAmount,
      paidAmount: totalAmount,
      currency: recurring.currency,
      entryDate: paidDate || getTodayDateStr(),
      dueDate: recurring.nextDueDate,
      paymentMethod: recurring.paymentMethod,
      paymentStatus: 'odendi',
      tenderId: '',
      tenderTrackingCode: '',
      notes: recurring.notes
        ? `${recurring.notes}\n(Düzenli plandan otomatik işlendi)`
        : 'Düzenli plandan otomatik işlendi',
    },
    memberIds,
    actor
  );

  const nextRemaining =
    recurring.remainingInstallments > 0 ? recurring.remainingInstallments - 1 : 0;
  const shouldRemainActive =
    recurring.remainingInstallments === 0 ? recurring.isActive : nextRemaining > 0;
  const nextDue = advanceRecurringDueDate(recurring.nextDueDate, recurring.frequency);

  await updateAccountingRecurring(recurring.id, {
    direction: recurring.direction,
    title: recurring.title,
    category: recurring.category,
    companyId: recurring.companyId,
    companyName: recurring.companyName,
    accountId: resolvedAccountId,
    accountName: resolvedAccountName,
    amount: recurring.amount,
    vatRate: recurring.vatRate,
    currency: recurring.currency,
    frequency: recurring.frequency,
    nextDueDate: nextDue,
    lastPaidDate: paidDate || getTodayDateStr(),
    remainingInstallments: nextRemaining,
    paymentMethod: recurring.paymentMethod,
    isActive: shouldRemainActive,
    notes: recurring.notes,
  });

  return entryId;
}

export async function deleteAccountingRecurring(
  currentUid: string,
  workspaceOwnerId: string,
  recurring: AccountingRecurring,
  options?: { actor?: ActorIdentity; memberIds?: string[]; isAdmin?: boolean }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(recurring, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan düzenli işlem planı silinemez.');
  }

  const path = `accountingRecurring/${recurring.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || recurring.memberIds);

  try {
    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'accounting_recurring',
      originalId: recurring.id,
      parentTenderId: '',
      parentTenderCode: '',
      title: clampString(recurring.title, 200) || 'Düzenli İşlem Planı',
      subtitle: clampString(`${recurring.companyName} · ${recurring.amount} ${recurring.currency}`, 200),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? recurring.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        recurring.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(recurring.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        direction: recurring.direction,
        title: recurring.title,
        category: recurring.category,
        companyId: recurring.companyId || '',
        companyName: recurring.companyName,
        accountId: recurring.accountId || '',
        accountName: recurring.accountName || '',
        amount: recurring.amount,
        vatRate: recurring.vatRate || 0,
        currency: recurring.currency,
        frequency: recurring.frequency,
        nextDueDate: recurring.nextDueDate,
        lastPaidDate: recurring.lastPaidDate || '',
        remainingInstallments: recurring.remainingInstallments || 0,
        paymentMethod: recurring.paymentMethod,
        isActive: Boolean(recurring.isActive),
        notes: recurring.notes || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'accountingRecurring', recurring.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5D-5. Ön Muhasebe — Aylık Bütçe Limitleri & Rezerv Hedefleri (Accounting Goals)
export type AccountingGoalInput = Omit<
  AccountingGoal,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

export function subscribeAccountingGoals(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: AccountingGoal[]) => void
) {
  const path = 'accountingGoals';
  const q = query(
    collection(db, 'accountingGoals'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AccountingGoal[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<AccountingGoal, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => a.title.localeCompare(b.title, 'tr'));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function createAccountingGoal(
  workspaceOwnerId: string,
  input: AccountingGoalInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const goalId = makeSafeId('hdf');
  const path = `accountingGoals/${goalId}`;
  const payload = {
    ownerId: workspaceOwnerId,
    goalType: input.goalType,
    title: clampString(input.title, SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Bütçe / Hedef',
    category: sanitizeAccountingCategory(input.category),
    linkedAccountId: normalizeOptionalDocId(input.linkedAccountId),
    targetAmount: Math.max(1, Number(input.targetAmount) || 1),
    currentAmount: Math.max(0, Number(input.currentAmount) || 0),
    currency: input.currency,
    targetDate: clampString(input.targetDate, 10),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    ...buildCreatorFields(actor),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'accountingGoals', goalId), payload);
    return goalId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAccountingGoal(
  goalId: string,
  input: AccountingGoalInput
): Promise<void> {
  const path = `accountingGoals/${goalId}`;
  const payload = {
    goalType: input.goalType,
    title: clampString(input.title, SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Bütçe / Hedef',
    category: sanitizeAccountingCategory(input.category),
    linkedAccountId: normalizeOptionalDocId(input.linkedAccountId),
    targetAmount: Math.max(1, Number(input.targetAmount) || 1),
    currentAmount: Math.max(0, Number(input.currentAmount) || 0),
    currency: input.currency,
    targetDate: clampString(input.targetDate, 10),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'accountingGoals', goalId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adjustAccountingGoalAmount(
  goalId: string,
  nextAmount: number
): Promise<void> {
  const path = `accountingGoals/${goalId}`;
  try {
    await updateDoc(doc(db, 'accountingGoals', goalId), {
      currentAmount: Math.max(0, Number(nextAmount) || 0),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAccountingGoal(
  currentUid: string,
  workspaceOwnerId: string,
  goal: AccountingGoal,
  options?: { actor?: ActorIdentity; memberIds?: string[]; isAdmin?: boolean }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(goal, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan bütçe/hedef kaydı silinemez.');
  }

  const path = `accountingGoals/${goal.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || goal.memberIds);

  try {
    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'accounting_goal',
      originalId: goal.id,
      parentTenderId: '',
      parentTenderCode: '',
      title: clampString(goal.title, 200) || 'Bütçe / Hedef',
      subtitle: clampString(`${goal.targetAmount} ${goal.currency}`, 200),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? goal.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        goal.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(goal.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        goalType: goal.goalType,
        title: goal.title,
        category: goal.category,
        linkedAccountId: goal.linkedAccountId || '',
        targetAmount: goal.targetAmount,
        currentAmount: goal.currentAmount || 0,
        currency: goal.currency,
        targetDate: goal.targetDate || '',
        notes: goal.notes || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'accountingGoals', goal.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5E. Proje Yönetimi (Projects)
export type ProjectInput = Omit<
  Project,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

export function subscribeProjects(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: Project[]) => void
) {
  const path = 'projects';
  const q = query(
    collection(db, 'projects'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: Project[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<Project, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const cmp = (b.startDate || '').localeCompare(a.startDate || '');
        if (cmp !== 0) return cmp;
        return a.title.localeCompare(b.title, 'tr');
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

function buildProjectManagerSummaryName(managers: ProjectManagerEntry[]): string {
  const names = managers
    .map((m) => clampString(m.displayName || m.email, SCHEMA_LIMITS.PERSON_MAX))
    .filter(Boolean);
  if (names.length === 0) return 'Proje Yöneticisi';
  if (names.length === 1) return names[0];
  const joined = names.join(', ');
  if (joined.length <= SCHEMA_LIMITS.PERSON_MAX) return joined;
  return clampString(
    `${names[0]} (+${names.length - 1} yönetici)`,
    SCHEMA_LIMITS.PERSON_MAX
  );
}

const VALID_CURRENCIES: ReadonlySet<string> = new Set(['TRY', 'USD', 'EUR']);
const VALID_PROJECT_STATUSES: ReadonlySet<string> = new Set([
  'planlama',
  'aktif',
  'askida',
  'tamamlandi',
  'iptal',
]);

function normalizeCurrencyCode(val?: string): CurrencyCode {
  const upper = clampString(val || '', 3).toUpperCase();
  return VALID_CURRENCIES.has(upper) ? (upper as CurrencyCode) : 'TRY';
}

function normalizeProjectStatus(val?: string): ProjectStatus {
  const clean = clampString(val || '', 32);
  return VALID_PROJECT_STATUSES.has(clean) ? (clean as ProjectStatus) : 'aktif';
}

function normalizeOptionalDocId(val?: string): string {
  const clean = clampString(val || '', 128);
  if (!clean) return '';
  return /^[a-zA-Z0-9_-]+$/.test(clean) ? clean : '';
}

export function normalizeProjectManagers(
  managers: ProjectManagerEntry[],
  fallback?: { uid: string; email: string; displayName: string }
): {
  managerUid: string;
  managerEmail: string;
  managerName: string;
  managerUids: string[];
  managers: ProjectManagerEntry[];
} {
  const validIdRegex = /^[a-zA-Z0-9_-]+$/;
  const seen = new Set<string>();
  const list: ProjectManagerEntry[] = [];
  for (const m of managers) {
    const uid = clampString(m?.uid || '', 128);
    if (!uid || !validIdRegex.test(uid) || seen.has(uid)) continue;
    seen.add(uid);
    const email = clampString((m?.email || '').toLowerCase(), SCHEMA_LIMITS.EMAIL_MAX);
    const displayName =
      clampString(m?.displayName || email, SCHEMA_LIMITS.PERSON_MAX) ||
      'Proje Yöneticisi';
    list.push({ uid, email, displayName });
    if (list.length >= 20) break;
  }
  if (list.length === 0 && fallback?.uid) {
    const uid = clampString(fallback.uid, 128);
    if (uid && validIdRegex.test(uid)) {
      const email = clampString((fallback.email || '').toLowerCase(), SCHEMA_LIMITS.EMAIL_MAX);
      const displayName =
        clampString(fallback.displayName || email, SCHEMA_LIMITS.PERSON_MAX) ||
        'Proje Yöneticisi';
      list.push({ uid, email, displayName });
    }
  }
  if (list.length === 0) {
    throw new Error('En az bir geçerli proje yöneticisi seçilmelidir.');
  }
  const primary = list[0];
  return {
    managerUid: primary.uid,
    managerEmail: primary.email,
    managerName: buildProjectManagerSummaryName(list),
    managerUids: list.map((m) => m.uid),
    managers: list,
  };
}

function normalizeRequiredDateStr(val?: string): string {
  const trimmed = clampString(val || '', 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : getTodayDateStr();
}

function normalizeOptionalDateStr(val?: string): string {
  const trimmed = clampString(val || '', 10);
  if (!trimmed) return '';
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : '';
}

export interface BuildCreateProjectPayloadParams {
  workspaceOwnerId: string;
  currentUid: string;
  input: ProjectInput;
  memberIds?: string[];
  actor: ActorIdentity;
}

export function buildCreateProjectPayload(params: BuildCreateProjectPayloadParams) {
  const validIdRegex = /^[a-zA-Z0-9_-]+$/;
  const currentUid = clampString(params.currentUid, 128);
  if (!currentUid || !validIdRegex.test(currentUid)) {
    throw new Error('Proje oluşturmak için geçerli aktif oturum UID gereklidir.');
  }
  const effectiveOwnerId = clampString(params.workspaceOwnerId || currentUid, 128);
  if (!validIdRegex.test(effectiveOwnerId)) {
    throw new Error('Geçersiz çalışma alanı sahip kimliği (ownerId).');
  }

  const managerFields = normalizeProjectManagers(params.input.managers || [], {
    uid: params.input.managerUid,
    email: params.input.managerEmail,
    displayName: params.input.managerName,
  });
  const numericAmount = Number(params.input.contractAmount);
  const createdByEmail = clampString(
    (params.actor.email || '').toLowerCase(),
    SCHEMA_LIMITS.EMAIL_MAX
  );
  const createdByName = clampString(
    params.actor.displayName || createdByEmail || 'Kullanıcı',
    100
  );

  return {
    ownerId: effectiveOwnerId,
    projectCode:
      clampString(params.input.projectCode, SCHEMA_LIMITS.PROJECT_CODE_MAX) ||
      `PRJ-${new Date().getFullYear()}`,
    tenderId: normalizeOptionalDocId(params.input.tenderId),
    tenderTrackingCode: clampString(
      params.input.tenderTrackingCode,
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    quoteId: normalizeOptionalDocId(params.input.quoteId),
    quoteNumber: clampString(params.input.quoteNumber || '', SCHEMA_LIMITS.QUOTE_NUMBER_MAX),
    title: clampString(params.input.title, SCHEMA_LIMITS.TITLE_MAX) || 'Proje',
    authority: clampString(params.input.authority, SCHEMA_LIMITS.AUTHORITY_MAX) || 'Kurum',
    contractAmount: Number.isFinite(numericAmount) ? Math.max(0, numericAmount) : 0,
    currency: normalizeCurrencyCode(params.input.currency),
    startDate: normalizeRequiredDateStr(params.input.startDate),
    endDate: normalizeOptionalDateStr(params.input.endDate),
    status: normalizeProjectStatus(params.input.status),
    ...managerFields,
    notes: clampString(params.input.notes, SCHEMA_LIMITS.NOTES_MAX),
    memberIds: buildMemberIds(
      effectiveOwnerId,
      [...(params.memberIds || []), ...managerFields.managerUids],
      currentUid
    ),
    createdBy: currentUid,
    createdByEmail,
    createdByName,
  };
}

export async function createProject(
  workspaceOwnerId: string,
  input: ProjectInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('Proje oluşturmak için aktif oturum gereklidir.');
  }
  if (!currentUser.emailVerified) {
    throw new Error('Proje oluşturmak için doğrulanmış e-posta adresi gereklidir.');
  }

  const projectId = makeSafeId('prj');
  const path = `projects/${projectId}`;
  const resolvedActor = resolveActor(actor);
  const basePayload = buildCreateProjectPayload({
    workspaceOwnerId,
    currentUid: currentUser.uid,
    input,
    memberIds,
    actor: resolvedActor,
  });
  const payload = {
    ...basePayload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'projects', projectId), payload);
    return projectId;
  } catch (error) {
    const firestoreErrorCode =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    const authEmailLower = (
      currentUser.email ||
      currentUser.providerData?.find((p) => Boolean(p?.email))?.email ||
      ''
    )
      .trim()
      .toLowerCase();

    let tokenHasEmailClaim: boolean | null = null;
    let tokenEmailVerifiedClaim: boolean | null = null;
    let tokenEmailMatchesBootstrap: boolean | null = null;
    let tokenEmailMatchesCreatedBy: boolean | null = null;
    let tokenInspectError: string | null = null;
    try {
      const tokenResult = await currentUser.getIdTokenResult();
      const claimEmail =
        typeof tokenResult.claims.email === 'string'
          ? tokenResult.claims.email.trim().toLowerCase()
          : '';
      tokenHasEmailClaim = Boolean(claimEmail);
      tokenEmailVerifiedClaim = tokenResult.claims.email_verified === true;
      tokenEmailMatchesBootstrap = claimEmail === BOOTSTRAP_ADMIN_EMAIL;
      tokenEmailMatchesCreatedBy =
        Boolean(claimEmail) && claimEmail === basePayload.createdByEmail.toLowerCase();
    } catch (tokenErr) {
      tokenInspectError =
        tokenErr instanceof Error ? tokenErr.message : String(tokenErr);
    }

    let tenderServerExists: boolean | null = null;
    let tenderServerHasOwnerId: boolean | null = null;
    let tenderServerOwnerMatchesAuth: boolean | null = null;
    let tenderServerMemberIdsIsArray: boolean | null = null;
    let tenderServerAuthInMemberIds: boolean | null = null;
    let tenderServerReadError: string | null = null;
    if (payload.tenderId) {
      try {
        const tenderSnap = await getDocFromServer(doc(db, 'tenders', payload.tenderId));
        tenderServerExists = tenderSnap.exists();
        if (tenderSnap.exists()) {
          const tData = tenderSnap.data() as Record<string, unknown>;
          tenderServerHasOwnerId = typeof tData.ownerId === 'string' && tData.ownerId.length > 0;
          tenderServerOwnerMatchesAuth = tData.ownerId === currentUser.uid;
          tenderServerMemberIdsIsArray = Array.isArray(tData.memberIds);
          tenderServerAuthInMemberIds =
            Array.isArray(tData.memberIds) && tData.memberIds.includes(currentUser.uid);
        }
      } catch (tErr) {
        tenderServerReadError = tErr instanceof Error ? tErr.message : String(tErr);
      }
    }

    let userDocServerExists: boolean | null = null;
    let userDocRole: string | null = null;
    let userDocStatus: string | null = null;
    let userDocWorkspaceMatchesOwner: boolean | null = null;
    let userDocCanViewProjects: boolean | null = null;
    let userDocReadError: string | null = null;
    try {
      const userSnap = await getDocFromServer(doc(db, 'users', currentUser.uid));
      userDocServerExists = userSnap.exists();
      if (userSnap.exists()) {
        const uData = userSnap.data() as Record<string, unknown>;
        userDocRole = typeof uData.role === 'string' ? uData.role : null;
        userDocStatus = typeof uData.status === 'string' ? uData.status : null;
        userDocWorkspaceMatchesOwner = uData.workspaceOwnerId === basePayload.ownerId;
        const perms =
          uData.permissions && typeof uData.permissions === 'object'
            ? (uData.permissions as Record<string, unknown>)
            : null;
        userDocCanViewProjects = Boolean(perms && perms.canViewProjects === true);
      }
    } catch (uErr) {
      userDocReadError = uErr instanceof Error ? uErr.message : String(uErr);
    }

    let adminDocServerExists: boolean | null = null;
    let adminDocReadError: string | null = null;
    try {
      const adminSnap = await getDocFromServer(doc(db, 'admins', currentUser.uid));
      adminDocServerExists = adminSnap.exists();
    } catch (aErr) {
      adminDocReadError = aErr instanceof Error ? aErr.message : String(aErr);
    }

    const createDiagnostics = {
      path,
      errorCode: firestoreErrorCode || 'unknown',
      firebaseProjectId: firebaseTargetInfo.projectId,
      firestoreDatabaseId: firebaseTargetInfo.firestoreDatabaseId,
      // Owner ve Creator eşleşmeleri (hassas e-posta/token değerleri hariç)
      ownerMatchesAuthUid: basePayload.ownerId === currentUser.uid,
      createdByMatchesAuth: basePayload.createdBy === currentUser.uid,
      createdByEmailPresent: basePayload.createdByEmail.length > 0,
      createdByEmailLengthValid: basePayload.createdByEmail.length <= SCHEMA_LIMITS.EMAIL_MAX,
      emailMatchesAuth:
        Boolean(authEmailLower) && basePayload.createdByEmail === authEmailLower,
      createdByNameValid: basePayload.createdByName.length <= 100,
      // E-posta ve ID Token claim doğrulaması
      emailVerified: currentUser.emailVerified,
      isBootstrapEmail: authEmailLower === BOOTSTRAP_ADMIN_EMAIL,
      tokenHasEmailClaim,
      tokenEmailVerifiedClaim,
      tokenEmailMatchesBootstrap,
      tokenEmailMatchesCreatedBy,
      tokenInspectError,
      // Sunucu doküman doğrulamaları
      userDocServerExists,
      userDocRole,
      userDocStatus,
      userDocWorkspaceMatchesOwner,
      userDocCanViewProjects,
      userDocReadError,
      adminDocServerExists,
      adminDocReadError,
      // Yönetici yetkisi (çoklu yönetici destekli)
      managerCount: payload.managerUids.length,
      managerUidInList: payload.managerUids.includes(payload.managerUid),
      authUidInManagerUids: payload.managerUids.includes(currentUser.uid),
      managerEmailValid: payload.managerEmail.length <= 120,
      managerNameValid: payload.managerName.length >= 1 && payload.managerName.length <= 100,
      managersValid:
        payload.managers.length >= 1 &&
        payload.managers.length <= 20 &&
        /^[a-zA-Z0-9_-]+$/.test(payload.managers[0].uid) &&
        payload.managers[0].email.length <= 120 &&
        payload.managers[0].displayName.length >= 1 &&
        payload.managers[0].displayName.length <= 100,
      allManagersValid: payload.managers.every(
        (m) =>
          /^[a-zA-Z0-9_-]+$/.test(m.uid) &&
          m.email.length <= 120 &&
          m.displayName.length >= 1 &&
          m.displayName.length <= 100
      ),
      memberCount: payload.memberIds.length,
      authUidInMemberIds: payload.memberIds.includes(currentUser.uid),
      ownerInMemberIds: payload.memberIds.includes(basePayload.ownerId),
      memberIdsValid:
        payload.memberIds.length <= 50 &&
        payload.memberIds.every(
          (id) => typeof id === 'string' && id.length >= 1 && id.length <= 128
        ),
      // İhale / Teklif erişimi
      tenderId: payload.tenderId,
      tenderIdPresent: Boolean(payload.tenderId),
      tenderAccessBypassedBlank: payload.tenderId === '',
      tenderServerExists,
      tenderServerHasOwnerId,
      tenderServerOwnerMatchesAuth,
      tenderServerMemberIdsIsArray,
      tenderServerAuthInMemberIds,
      tenderServerReadError,
      quoteId: payload.quoteId,
      quoteIdPresent: Boolean(payload.quoteId),
      quoteIdValid:
        payload.quoteId === '' ||
        (payload.quoteId.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(payload.quoteId)),
      // Şema kontrolleri
      projectCodeValid: payload.projectCode.length >= 1 && payload.projectCode.length <= 32,
      tenderTrackingCodeValid: payload.tenderTrackingCode.length <= 32,
      quoteNumberValid: payload.quoteNumber.length <= 40,
      titleValid: payload.title.length >= 1 && payload.title.length <= 200,
      authorityValid: payload.authority.length >= 1 && payload.authority.length <= 160,
      contractAmountValid: typeof payload.contractAmount === 'number' && payload.contractAmount >= 0,
      currency: payload.currency,
      currencyValid: VALID_CURRENCIES.has(payload.currency),
      status: payload.status,
      statusValid: VALID_PROJECT_STATUSES.has(payload.status),
      notesValid: payload.notes.length <= 2000,
      // Tarih kontrolleri
      startDate: payload.startDate,
      endDate: payload.endDate,
      startDateFormatOk: /^\d{4}-\d{2}-\d{2}$/.test(payload.startDate),
      endDateFormatOk: payload.endDate === '' || /^\d{4}-\d{2}-\d{2}$/.test(payload.endDate),
      errorMessage: error instanceof Error ? error.message : String(error),
    };
    console.error('[createProject] Firestore create başarısız:', createDiagnostics);
    handleFirestoreError(error, OperationType.CREATE, path, createDiagnostics);
  }
}

export function buildUpdateProjectPayload(
  input: Omit<
    ProjectInput,
    'managerUid' | 'managerEmail' | 'managerName' | 'managerUids' | 'managers'
  > & {
    managers?: ProjectManagerEntry[];
  },
  options?: {
    workspaceOwnerId?: string;
    currentUid?: string;
    preservedMemberIds?: string[];
    managerUids?: string[];
    includeManagers?: boolean;
  }
) {
  const numericAmount = Number(input.contractAmount);
  const basePayload: Record<string, unknown> = {
    projectCode:
      clampString(input.projectCode, SCHEMA_LIMITS.PROJECT_CODE_MAX) ||
      `PRJ-${new Date().getFullYear()}`,
    tenderId: normalizeOptionalDocId(input.tenderId),
    tenderTrackingCode: clampString(
      input.tenderTrackingCode,
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    quoteId: normalizeOptionalDocId(input.quoteId),
    quoteNumber: clampString(input.quoteNumber || '', SCHEMA_LIMITS.QUOTE_NUMBER_MAX),
    title: clampString(input.title, SCHEMA_LIMITS.TITLE_MAX) || 'Proje',
    authority: clampString(input.authority, SCHEMA_LIMITS.AUTHORITY_MAX) || 'Kurum',
    contractAmount: Number.isFinite(numericAmount) ? Math.max(0, numericAmount) : 0,
    currency: normalizeCurrencyCode(input.currency),
    startDate: normalizeRequiredDateStr(input.startDate),
    endDate: normalizeOptionalDateStr(input.endDate),
    status: normalizeProjectStatus(input.status),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
  };

  let effectiveManagerUids = options?.managerUids || [];
  if (options?.includeManagers && Array.isArray(input.managers) && input.managers.length > 0) {
    const managerFields = normalizeProjectManagers(input.managers);
    Object.assign(basePayload, managerFields);
    effectiveManagerUids = managerFields.managerUids;
  }

  if (options?.preservedMemberIds && options.preservedMemberIds.length > 0) {
    basePayload.memberIds = buildMemberIds(
      options.workspaceOwnerId || '',
      [...effectiveManagerUids, ...(options.preservedMemberIds || [])],
      options.currentUid
    );
  }

  return basePayload;
}

const PROJECT_REQUIRED_RULE_KEYS = [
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

const PROJECT_ALLOWED_RULE_KEYS = new Set<string>([
  ...PROJECT_REQUIRED_RULE_KEYS,
  'quoteId',
  'quoteNumber',
  'managerUids',
  'managers',
  'memberIds',
  'createdBy',
  'createdByEmail',
  'createdByName',
]);

function inspectProjectDocSchemaParity(
  existingDoc: Record<string, unknown> | null,
  patchFields: Record<string, unknown>
) {
  if (!existingDoc) {
    return null;
  }
  const merged: Record<string, unknown> = {
    ...existingDoc,
    ...patchFields,
  };
  const keys = Object.keys(merged);
  const missingRequiredKeys = PROJECT_REQUIRED_RULE_KEYS.filter(
    (k) => !(k in merged)
  );
  const unexpectedKeys = keys.filter((k) => !PROJECT_ALLOWED_RULE_KEYS.has(k));
  const validIdRe = /^[a-zA-Z0-9_-]+$/;
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const isTs = (v: unknown) =>
    Boolean(
      v &&
        typeof v === 'object' &&
        'toMillis' in v &&
        typeof (v as { toMillis?: unknown }).toMillis === 'function'
    );

  return {
    missingRequiredKeys,
    unexpectedKeys,
    ownerIdValid:
      typeof merged.ownerId === 'string' &&
      merged.ownerId.length >= 1 &&
      merged.ownerId.length <= 128 &&
      validIdRe.test(merged.ownerId),
    projectCodeValid:
      typeof merged.projectCode === 'string' &&
      merged.projectCode.length >= 1 &&
      merged.projectCode.length <= 32,
    tenderIdValid:
      typeof merged.tenderId === 'string' &&
      merged.tenderId.length <= 128 &&
      (merged.tenderId === '' || validIdRe.test(merged.tenderId)),
    tenderTrackingCodeValid:
      typeof merged.tenderTrackingCode === 'string' &&
      merged.tenderTrackingCode.length <= 32,
    quoteIdValid:
      !('quoteId' in merged) ||
      (typeof merged.quoteId === 'string' &&
        merged.quoteId.length <= 128 &&
        (merged.quoteId === '' || validIdRe.test(merged.quoteId))),
    quoteNumberValid:
      !('quoteNumber' in merged) ||
      (typeof merged.quoteNumber === 'string' && merged.quoteNumber.length <= 40),
    titleValid:
      typeof merged.title === 'string' &&
      merged.title.length >= 1 &&
      merged.title.length <= 200,
    authorityValid:
      typeof merged.authority === 'string' &&
      merged.authority.length >= 1 &&
      merged.authority.length <= 160,
    contractAmountValid:
      typeof merged.contractAmount === 'number' && merged.contractAmount >= 0,
    currencyValid:
      typeof merged.currency === 'string' && VALID_CURRENCIES.has(merged.currency),
    startDateValid:
      typeof merged.startDate === 'string' &&
      merged.startDate.length === 10 &&
      dateRe.test(merged.startDate),
    endDateValid:
      typeof merged.endDate === 'string' &&
      merged.endDate.length <= 10 &&
      (merged.endDate === '' || dateRe.test(merged.endDate)),
    statusValid:
      typeof merged.status === 'string' &&
      merged.status.length <= 32 &&
      VALID_PROJECT_STATUSES.has(merged.status),
    managerUidValid:
      typeof merged.managerUid === 'string' &&
      merged.managerUid.length >= 1 &&
      merged.managerUid.length <= 128 &&
      validIdRe.test(merged.managerUid),
    managerEmailValid:
      typeof merged.managerEmail === 'string' && merged.managerEmail.length <= 120,
    managerNameValid:
      typeof merged.managerName === 'string' &&
      merged.managerName.length >= 1 &&
      merged.managerName.length <= 100,
    managerUidsValid:
      !('managerUids' in merged) ||
      (Array.isArray(merged.managerUids) &&
        merged.managerUids.length >= 1 &&
        merged.managerUids.length <= 20 &&
        merged.managerUids.every(
          (id) =>
            typeof id === 'string' &&
            id.length >= 1 &&
            id.length <= 128 &&
            validIdRe.test(id)
        )),
    managersValid:
      !('managers' in merged) ||
      (Array.isArray(merged.managers) &&
        merged.managers.length >= 1 &&
        merged.managers.length <= 20 &&
        merged.managers.every((entry) => {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
          const m = entry as Record<string, unknown>;
          const mKeys = Object.keys(m);
          return (
            mKeys.length === 3 &&
            'uid' in m &&
            'email' in m &&
            'displayName' in m &&
            typeof m.uid === 'string' &&
            m.uid.length >= 1 &&
            m.uid.length <= 128 &&
            validIdRe.test(m.uid) &&
            typeof m.email === 'string' &&
            m.email.length <= 120 &&
            typeof m.displayName === 'string' &&
            m.displayName.length >= 1 &&
            m.displayName.length <= 100
          );
        })),
    managerUidInList:
      !('managerUids' in merged) ||
      (Array.isArray(merged.managerUids) &&
        typeof merged.managerUid === 'string' &&
        merged.managerUids.includes(merged.managerUid)),
    notesValid: typeof merged.notes === 'string' && merged.notes.length <= 2000,
    memberIdsValid:
      !('memberIds' in merged) ||
      (Array.isArray(merged.memberIds) &&
        merged.memberIds.length <= 50 &&
        merged.memberIds.every(
          (id) => typeof id === 'string' && id.length >= 1 && id.length <= 128
        )),
    createdByValid:
      !('createdBy' in merged) ||
      (typeof merged.createdBy === 'string' &&
        merged.createdBy.length <= 128 &&
        (merged.createdBy === '' || validIdRe.test(merged.createdBy))),
    createdByEmailValid:
      !('createdByEmail' in merged) ||
      (typeof merged.createdByEmail === 'string' &&
        merged.createdByEmail.length <= 120),
    createdByNameValid:
      !('createdByName' in merged) ||
      (typeof merged.createdByName === 'string' && merged.createdByName.length <= 100),
    existingCreatedAtIsTimestamp: isTs(existingDoc.createdAt),
    patchKeys: Object.keys(patchFields),
  };
}

export async function updateProject(
  projectId: string,
  input: Omit<
    ProjectInput,
    'managerUid' | 'managerEmail' | 'managerName' | 'managerUids' | 'managers'
  > & {
    managers?: ProjectManagerEntry[];
  },
  options?: {
    workspaceOwnerId?: string;
    preservedMemberIds?: string[];
    managerUids?: string[];
    includeManagers?: boolean;
  }
): Promise<void> {
  const path = `projects/${projectId}`;
  const basePatch = buildUpdateProjectPayload(input, {
    ...options,
    currentUid: auth.currentUser?.uid,
  });
  const payload = {
    ...basePatch,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'projects', projectId), payload);
  } catch (error) {
    let schemaParity: ReturnType<typeof inspectProjectDocSchemaParity> = null;
    try {
      const projectSnap = await getDocFromServer(doc(db, 'projects', projectId));
      const pData = projectSnap.exists()
        ? (projectSnap.data() as Record<string, unknown>)
        : null;
      schemaParity = inspectProjectDocSchemaParity(pData, basePatch);
    } catch {
      // Ignore secondary diagnostic read failure
    }
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      path,
      schemaParity
        ? {
            firebaseProjectId: firebaseTargetInfo.projectId,
            firestoreDatabaseId: firebaseTargetInfo.firestoreDatabaseId,
            includeManagers: Boolean(options?.includeManagers),
            schemaParity,
          }
        : undefined
    );
  }
}

export function buildReassignProjectManagersPayload(
  managers: ProjectManagerEntry[],
  memberIds?: string[],
  currentUid?: string
) {
  const managerFields = normalizeProjectManagers(managers);
  const updatePayload: Record<string, unknown> = {
    ...managerFields,
  };
  if (Array.isArray(memberIds) && memberIds.length > 0) {
    const cleanMemberIds = Array.from(
      new Set(
        [
          ...managerFields.managerUids,
          ...(currentUid ? [currentUid] : []),
          ...memberIds,
        ]
          .map((id) => clampString(id, 128))
          .filter((id) => /^[a-zA-Z0-9_-]+$/.test(id))
      )
    ).slice(0, 50);
    if (cleanMemberIds.length > 0) {
      updatePayload.memberIds = cleanMemberIds;
    }
  }
  return {
    managerFields,
    updatePayload,
  };
}

export async function reassignProjectManagers(
  projectId: string,
  managers: ProjectManagerEntry[],
  memberIds?: string[]
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('Yönetici atama işlemi için aktif Firebase oturumu bulunamadı.');
  }
  if (!currentUser.emailVerified) {
    throw new Error('Yönetici atama işlemi için doğrulanmış e-posta hesabı gereklidir.');
  }
  const cleanProjectId = clampString(projectId, 128);
  if (!cleanProjectId || !/^[a-zA-Z0-9_-]+$/.test(cleanProjectId)) {
    throw new Error('Geçersiz proje kimliği.');
  }
  const path = `projects/${cleanProjectId}`;
  const { managerFields, updatePayload } = buildReassignProjectManagersPayload(
    managers,
    memberIds,
    currentUser.uid
  );
  try {
    await updateDoc(doc(db, 'projects', cleanProjectId), {
      ...updatePayload,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const firestoreErrorCode =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    let tokenEmailVerifiedClaim: boolean | null = null;
    let tokenEmailMatchesBootstrap: boolean | null = null;
    try {
      const tokenResult = await currentUser.getIdTokenResult();
      const claimEmail =
        typeof tokenResult.claims.email === 'string'
          ? tokenResult.claims.email.trim().toLowerCase()
          : '';
      tokenEmailVerifiedClaim = tokenResult.claims.email_verified === true;
      tokenEmailMatchesBootstrap = claimEmail === BOOTSTRAP_ADMIN_EMAIL;
    } catch {
      // Ignore token diagnostics error
    }
    let userDocRole: string | null = null;
    let userDocStatus: string | null = null;
    let userDocWorkspaceMatchesProjectOwner: boolean | null = null;
    let projectOwnerMatchesAuth: boolean | null = null;
    let projectServerExists: boolean | null = null;
    let schemaParity: ReturnType<typeof inspectProjectDocSchemaParity> = null;
    try {
      const [userSnap, projectSnap] = await Promise.all([
        getDocFromServer(doc(db, 'users', currentUser.uid)),
        getDocFromServer(doc(db, 'projects', cleanProjectId)),
      ]);
      const uData = userSnap.exists() ? (userSnap.data() as Record<string, unknown>) : null;
      const pData = projectSnap.exists() ? (projectSnap.data() as Record<string, unknown>) : null;
      userDocRole = uData && typeof uData.role === 'string' ? uData.role : null;
      userDocStatus = uData && typeof uData.status === 'string' ? uData.status : null;
      projectServerExists = projectSnap.exists();
      if (pData && typeof pData.ownerId === 'string') {
        projectOwnerMatchesAuth = pData.ownerId === currentUser.uid;
        userDocWorkspaceMatchesProjectOwner = Boolean(
          uData && uData.workspaceOwnerId === pData.ownerId
        );
      }
      schemaParity = inspectProjectDocSchemaParity(pData, updatePayload);
    } catch {
      // Ignore server doc diagnostics error
    }
    const reassignDiagnostics = {
      path,
      errorCode: firestoreErrorCode || 'unknown',
      firebaseProjectId: firebaseTargetInfo.projectId,
      firestoreDatabaseId: firebaseTargetInfo.firestoreDatabaseId,
      emailVerified: currentUser.emailVerified,
      tokenEmailVerifiedClaim,
      tokenEmailMatchesBootstrap,
      userDocRole,
      userDocStatus,
      projectServerExists,
      projectOwnerMatchesAuth,
      userDocWorkspaceMatchesProjectOwner,
      managerCount: managerFields.managerUids.length,
      managerUidInList: managerFields.managerUids.includes(managerFields.managerUid),
      allManagersValid: managerFields.managers.every(
        (m) =>
          /^[a-zA-Z0-9_-]+$/.test(m.uid) &&
          m.email.length <= 120 &&
          m.displayName.length >= 1 &&
          m.displayName.length <= 100
      ),
      memberIdsCount: Array.isArray(updatePayload.memberIds)
        ? updatePayload.memberIds.length
        : 0,
      schemaParity,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
    console.error('[reassignProjectManagers] Firestore update başarısız:', reassignDiagnostics);
    handleFirestoreError(error, OperationType.UPDATE, path, reassignDiagnostics);
  }
}

export async function reassignProjectManager(
  projectId: string,
  manager: { uid: string; email: string; displayName: string }
): Promise<void> {
  return reassignProjectManagers(projectId, [manager]);
}

export async function deleteProject(
  currentUid: string,
  workspaceOwnerId: string,
  project: Project,
  options?: {
    actor?: ActorIdentity;
    memberIds?: string[];
    isAdmin?: boolean;
  }
): Promise<void> {
  if (!options?.isAdmin && !isProjectManager(project, currentUid)) {
    throw new Error('Bu projeyi yalnızca atanmış proje yöneticisi silebilir.');
  }
  if (!options?.isAdmin && !isOwnRecord(project, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan proje kaydı silinemez.');
  }

  const path = `projects/${project.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || project.memberIds);

  const txSnap = await getDocs(
    query(
      collection(db, 'projectTransactions'),
      ownerOrMemberFilter(currentUid, workspaceOwnerId),
      where('projectId', '==', project.id)
    )
  );
  const childTxs: ProjectTransaction[] = txSnap.docs.map((d) => ({
    ...(d.data() as Omit<ProjectTransaction, 'id'>),
    id: d.id,
  }));

  if (!options?.isAdmin) {
    const foreignTx = childTxs.find((tx) => !isOwnRecord(tx, currentUid));
    if (foreignTx) {
      throw new Error(
        `Bu projede başka bir kullanıcı tarafından oluşturulmuş işlem ("${foreignTx.title}") bulunduğu için proje silinemez.`
      );
    }
  }

  try {
    for (const tx of childTxs) {
      await deleteProjectTransaction(currentUid, workspaceOwnerId, project, tx, {
        actor,
        memberIds: members,
        isAdmin: options?.isAdmin,
      });
    }

    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'project',
      originalId: project.id,
      parentTenderId: project.tenderId || '',
      parentTenderCode: clampString(project.tenderTrackingCode || project.projectCode, 64),
      title: clampString(project.title, 200) || 'Proje Kaydı',
      subtitle: clampString(
        `${project.projectCode} · Yönetici: ${formatProjectManagerNames(project)}`,
        200
      ),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? project.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        project.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(project.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        projectCode: project.projectCode,
        tenderId: project.tenderId || '',
        tenderTrackingCode: project.tenderTrackingCode || '',
        quoteId: project.quoteId || '',
        quoteNumber: project.quoteNumber || '',
        title: project.title,
        authority: project.authority,
        contractAmount: project.contractAmount || 0,
        currency: project.currency || 'TRY',
        startDate: project.startDate || getTodayDateStr(),
        endDate: project.endDate || '',
        status: project.status || 'aktif',
        managerUid: project.managerUid,
        managerEmail: project.managerEmail || '',
        managerName: project.managerName,
        managerUids: project.managerUids || [project.managerUid],
        managers: project.managers || [
          {
            uid: project.managerUid,
            email: project.managerEmail || '',
            displayName: project.managerName,
          },
        ],
        notes: project.notes || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'projects', project.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5F. Proje İşlemleri (Gelen Faturalar, Kesilen Faturalar, Proje Giderleri)
export type ProjectTransactionInput = Omit<
  ProjectTransaction,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

export function subscribeProjectTransactions(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: ProjectTransaction[]) => void
) {
  const path = 'projectTransactions';
  const q = query(
    collection(db, 'projectTransactions'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: ProjectTransaction[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<ProjectTransaction, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const cmp = (b.txDate || '').localeCompare(a.txDate || '');
        if (cmp !== 0) return cmp;
        return a.title.localeCompare(b.title, 'tr');
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function createProjectTransaction(
  workspaceOwnerId: string,
  input: ProjectTransactionInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const txId = makeSafeId('ptx');
  const path = `projectTransactions/${txId}`;
  const vatRate = Math.max(0, Math.min(100, Number(input.vatRate) || 0));
  const subtotalAmount = Math.max(0, Number(input.subtotalAmount) || 0);
  const vatAmount = Math.max(0, Number(input.vatAmount) || 0);
  const totalAmount = Math.max(0, Number(input.totalAmount) || 0);
  const paidAmount = Math.max(0, Number(input.paidAmount) || 0);

  const payload = {
    ownerId: workspaceOwnerId,
    projectId: clampString(input.projectId, 128),
    projectCode: clampString(input.projectCode, SCHEMA_LIMITS.PROJECT_CODE_MAX),
    projectTitle: clampString(input.projectTitle, SCHEMA_LIMITS.TITLE_MAX),
    tenderId: clampString(input.tenderId, 128),
    tenderTrackingCode: clampString(
      input.tenderTrackingCode,
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    txType: input.txType,
    category:
      clampString(input.category, SCHEMA_LIMITS.PROJECT_CATEGORY_MAX) ||
      'Diğer Gelir / Gider',
    companyId: clampString(input.companyId, 128),
    companyName:
      clampString(input.companyName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Firma',
    invoiceNo: clampString(input.invoiceNo, SCHEMA_LIMITS.INVOICE_NO_MAX),
    title:
      clampString(input.title, SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Proje İşlemi',
    vatRate,
    subtotalAmount,
    vatAmount,
    totalAmount,
    paidAmount,
    currency: input.currency,
    txDate: clampString(input.txDate, 10) || getTodayDateStr(),
    dueDate: clampString(input.dueDate, 10),
    paymentMethod: input.paymentMethod,
    paymentStatus: input.paymentStatus,
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    ...buildCreatorFields(actor),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'projectTransactions', txId), payload);
    return txId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProjectTransaction(
  txId: string,
  input: Omit<ProjectTransactionInput, 'projectId'>
): Promise<void> {
  const path = `projectTransactions/${txId}`;
  const vatRate = Math.max(0, Math.min(100, Number(input.vatRate) || 0));
  const subtotalAmount = Math.max(0, Number(input.subtotalAmount) || 0);
  const vatAmount = Math.max(0, Number(input.vatAmount) || 0);
  const totalAmount = Math.max(0, Number(input.totalAmount) || 0);
  const paidAmount = Math.max(0, Number(input.paidAmount) || 0);

  const payload = {
    projectCode: clampString(input.projectCode, SCHEMA_LIMITS.PROJECT_CODE_MAX),
    projectTitle: clampString(input.projectTitle, SCHEMA_LIMITS.TITLE_MAX),
    tenderId: clampString(input.tenderId, 128),
    tenderTrackingCode: clampString(
      input.tenderTrackingCode,
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    txType: input.txType,
    category:
      clampString(input.category, SCHEMA_LIMITS.PROJECT_CATEGORY_MAX) ||
      'Diğer Gelir / Gider',
    companyId: clampString(input.companyId, 128),
    companyName:
      clampString(input.companyName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Firma',
    invoiceNo: clampString(input.invoiceNo, SCHEMA_LIMITS.INVOICE_NO_MAX),
    title:
      clampString(input.title, SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Proje İşlemi',
    vatRate,
    subtotalAmount,
    vatAmount,
    totalAmount,
    paidAmount,
    currency: input.currency,
    txDate: clampString(input.txDate, 10) || getTodayDateStr(),
    dueDate: clampString(input.dueDate, 10),
    paymentMethod: input.paymentMethod,
    paymentStatus: input.paymentStatus,
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'projectTransactions', txId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateProjectTransactionPayment(
  txId: string,
  paymentStatus: AccountingPaymentStatus,
  paidAmount: number,
  paymentMethod: AccountingPaymentMethod
): Promise<void> {
  const path = `projectTransactions/${txId}`;
  try {
    await updateDoc(doc(db, 'projectTransactions', txId), {
      paymentStatus,
      paidAmount: Math.max(0, Number(paidAmount) || 0),
      paymentMethod,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProjectTransaction(
  currentUid: string,
  workspaceOwnerId: string,
  project: Project,
  tx: ProjectTransaction,
  options?: {
    actor?: ActorIdentity;
    memberIds?: string[];
    isAdmin?: boolean;
  }
): Promise<void> {
  if (!options?.isAdmin && !isProjectManager(project, currentUid)) {
    throw new Error('Bu projenin işlemlerini yalnızca atanmış proje yöneticisi silebilir.');
  }
  if (!options?.isAdmin && !isOwnRecord(tx, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan proje işlemi silinemez.');
  }

  const path = `projectTransactions/${tx.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || tx.memberIds);

  try {
    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'project_transaction',
      originalId: tx.id,
      parentTenderId: tx.tenderId || '',
      parentTenderCode: clampString(tx.tenderTrackingCode || tx.projectCode, 64),
      title: clampString(tx.title, 200) || 'Proje İşlemi',
      subtitle: clampString(
        `${PROJECT_TX_TYPE_LABELS[tx.txType] || tx.txType} · ${tx.companyName}${
          tx.invoiceNo ? ` · Belge: ${tx.invoiceNo}` : ''
        }`,
        200
      ),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? tx.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        tx.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(tx.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        projectId: tx.projectId,
        projectCode: tx.projectCode || '',
        projectTitle: tx.projectTitle || project.title,
        tenderId: tx.tenderId || '',
        tenderTrackingCode: tx.tenderTrackingCode || '',
        txType: tx.txType,
        category: tx.category || '',
        companyId: tx.companyId || '',
        companyName: tx.companyName,
        invoiceNo: tx.invoiceNo || '',
        title: tx.title,
        vatRate: tx.vatRate || 0,
        subtotalAmount: tx.subtotalAmount || 0,
        vatAmount: tx.vatAmount || 0,
        totalAmount: tx.totalAmount || 0,
        paidAmount: tx.paidAmount || 0,
        currency: tx.currency || 'TRY',
        txDate: tx.txDate || getTodayDateStr(),
        dueDate: tx.dueDate || '',
        paymentMethod: tx.paymentMethod || 'banka_havale',
        paymentStatus: tx.paymentStatus || 'bekliyor',
        notes: tx.notes || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'projectTransactions', tx.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5G. Özel Sektör Teklif ve Proforma Yönetimi (SalesQuotes)
export type SalesQuoteInput = Omit<
  SalesQuote,
  | 'id'
  | 'ownerId'
  | 'memberIds'
  | 'createdBy'
  | 'createdByEmail'
  | 'createdByName'
  | 'createdAt'
  | 'updatedAt'
>;

function sanitizeSalesQuoteItems(items: SalesQuoteItem[]): SalesQuoteItem[] {
  return (items || []).slice(0, 100).map((it, idx) => {
    const qty = Math.max(0, Number(it.quantity) || 0);
    const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
    const discountRate = Math.max(0, Math.min(100, Number(it.discountRate) || 0));
    const vatRate = Math.max(0, Math.min(100, Number(it.vatRate) || 0));
    const gross = qty * unitPrice;
    const netSubtotal = Number((gross * (1 - discountRate / 100)).toFixed(2));
    const vatAmount = Number(((netSubtotal * vatRate) / 100).toFixed(2));
    const total = Number((netSubtotal + vatAmount).toFixed(2));

    return {
      id: clampString(it.id || `qi_${idx + 1}`, 64) || `qi_${idx + 1}`,
      productId: clampString(it.productId || '', 128),
      stockNumber: clampString(it.stockNumber || '', SCHEMA_LIMITS.STOCK_NUMBER_MAX),
      partNumber: clampString(it.partNumber || '', SCHEMA_LIMITS.PART_NUMBER_MAX),
      materialName:
        clampString(it.materialName || 'Ürün / Hizmet', SCHEMA_LIMITS.MATERIAL_NAME_MAX) ||
        'Ürün / Hizmet',
      supplierCompany: clampString(
        it.supplierCompany || '',
        SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX
      ),
      description: clampString(it.description || '', 300),
      quantity: qty,
      unit: clampString(it.unit || 'Adet', SCHEMA_LIMITS.UNIT_MAX) || 'Adet',
      unitPrice,
      discountRate,
      vatRate,
      subtotal: netSubtotal,
      vatAmount,
      total,
      sourceCurrency: it.sourceCurrency || 'TRY',
      sourceUnitPrice: Math.max(0, Number(it.sourceUnitPrice) || unitPrice),
    };
  });
}

function buildSalesQuotePayload(input: SalesQuoteInput) {
  const cleanItems = sanitizeSalesQuoteItems(input.items);
  const computedSubtotal = Number(
    cleanItems.reduce((acc, it) => acc + it.subtotal, 0).toFixed(2)
  );
  const computedDiscount = Number(
    cleanItems
      .reduce((acc, it) => acc + it.quantity * it.unitPrice * (it.discountRate / 100), 0)
      .toFixed(2)
  );
  const computedVat = Number(
    cleanItems.reduce((acc, it) => acc + it.vatAmount, 0).toFixed(2)
  );
  const computedGrand = Number((computedSubtotal + computedVat).toFixed(2));

  return {
    quoteNumber:
      clampString(input.quoteNumber, SCHEMA_LIMITS.QUOTE_NUMBER_MAX) ||
      `TKL-${new Date().getFullYear()}-01`,
    docType: input.docType,
    status: input.status,
    customerId: clampString(input.customerId, 128),
    customerName:
      clampString(input.customerName, SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Müşteri Firma',
    customerTaxOffice: clampString(input.customerTaxOffice, SCHEMA_LIMITS.TAX_OFFICE_MAX),
    customerTaxNumber: clampString(input.customerTaxNumber, SCHEMA_LIMITS.TAX_NUMBER_MAX),
    customerContactPerson: clampString(
      input.customerContactPerson,
      SCHEMA_LIMITS.PERSON_MAX
    ),
    customerPhone: clampString(input.customerPhone, SCHEMA_LIMITS.PHONE_MAX),
    customerEmail: clampString(input.customerEmail, SCHEMA_LIMITS.EMAIL_MAX),
    customerAddress: clampString(input.customerAddress, SCHEMA_LIMITS.ADDRESS_MAX),
    title: clampString(input.title, SCHEMA_LIMITS.TITLE_MAX) || 'Özel Sektör Satış Teklifi',
    issueDate: clampString(input.issueDate, 10) || getTodayDateStr(),
    validUntilDate: clampString(input.validUntilDate, 10),
    currency: input.currency,
    exchangeNote: clampString(input.exchangeNote, 200),
    deliveryTerms: clampString(input.deliveryTerms, 300),
    paymentTerms: clampString(input.paymentTerms, 300),
    warrantyTerms: clampString(input.warrantyTerms, 300),
    bankInfo: clampString(input.bankInfo, 300),
    notes: clampString(input.notes, SCHEMA_LIMITS.NOTES_MAX),
    items: cleanItems,
    subtotalAmount: cleanItems.length > 0 ? computedSubtotal : Math.max(0, Number(input.subtotalAmount) || 0),
    discountTotal: cleanItems.length > 0 ? computedDiscount : Math.max(0, Number(input.discountTotal) || 0),
    vatTotal: cleanItems.length > 0 ? computedVat : Math.max(0, Number(input.vatTotal) || 0),
    grandTotal: cleanItems.length > 0 ? computedGrand : Math.max(0, Number(input.grandTotal) || 0),
    linkedProjectId: clampString(input.linkedProjectId, 128),
    linkedProjectCode: clampString(input.linkedProjectCode, SCHEMA_LIMITS.PROJECT_CODE_MAX),
    orderConfirmedDate: clampString(input.orderConfirmedDate, 10),
  };
}

export function subscribeSalesQuotes(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: SalesQuote[]) => void
) {
  const path = 'salesQuotes';
  const q = query(
    collection(db, 'salesQuotes'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: SalesQuote[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<SalesQuote, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const cmp = (b.issueDate || '').localeCompare(a.issueDate || '');
        if (cmp !== 0) return cmp;
        return (b.quoteNumber || '').localeCompare(a.quoteNumber || '', 'tr');
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function createSalesQuote(
  workspaceOwnerId: string,
  input: SalesQuoteInput,
  memberIds?: string[],
  actor?: ActorIdentity
): Promise<string> {
  const quoteId = makeSafeId('tkl');
  const path = `salesQuotes/${quoteId}`;
  const payload = {
    ownerId: workspaceOwnerId,
    ...buildSalesQuotePayload(input),
    memberIds: buildMemberIds(workspaceOwnerId, memberIds),
    ...buildCreatorFields(actor),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'salesQuotes', quoteId), payload);
    return quoteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSalesQuote(
  quoteId: string,
  input: SalesQuoteInput
): Promise<void> {
  const path = `salesQuotes/${quoteId}`;
  const payload = {
    ...buildSalesQuotePayload(input),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'salesQuotes', quoteId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateSalesQuoteStatus(
  quoteId: string,
  status: SalesQuoteStatus,
  orderConfirmedDate = ''
): Promise<void> {
  const path = `salesQuotes/${quoteId}`;
  try {
    await updateDoc(doc(db, 'salesQuotes', quoteId), {
      status,
      orderConfirmedDate:
        status === 'siparis_onaylandi'
          ? clampString(orderConfirmedDate || getTodayDateStr(), 10)
          : clampString(orderConfirmedDate, 10),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function linkProjectToSalesQuote(
  quoteId: string,
  linkedProjectId: string,
  linkedProjectCode: string,
  orderConfirmedDate = ''
): Promise<void> {
  const path = `salesQuotes/${quoteId}`;
  try {
    await updateDoc(doc(db, 'salesQuotes', quoteId), {
      status: 'siparis_onaylandi',
      orderConfirmedDate: clampString(orderConfirmedDate || getTodayDateStr(), 10),
      linkedProjectId: clampString(linkedProjectId, 128),
      linkedProjectCode: clampString(linkedProjectCode, SCHEMA_LIMITS.PROJECT_CODE_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSalesQuote(
  currentUid: string,
  workspaceOwnerId: string,
  quote: SalesQuote,
  options?: {
    actor?: ActorIdentity;
    memberIds?: string[];
    isAdmin?: boolean;
  }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(quote, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan teklif/proforma silinemez.');
  }

  const path = `salesQuotes/${quote.id}`;
  const actor = resolveActor(options?.actor);
  const members = buildMemberIds(workspaceOwnerId, options?.memberIds || quote.memberIds);

  try {
    const trashId = makeSafeId('tr');
    await setDoc(doc(db, 'recycleBin', trashId), {
      ownerId: workspaceOwnerId,
      entityType: 'sales_quote',
      originalId: quote.id,
      parentTenderId: '',
      parentTenderCode: clampString(quote.quoteNumber, 64),
      title: clampString(`${quote.quoteNumber} · ${quote.title}`, 200) || 'Teklif / Proforma',
      subtitle: clampString(
        `${SALES_QUOTE_DOC_TYPE_LABELS[quote.docType] || quote.docType} · ${quote.customerName}`,
        200
      ),
      createdBy: sanitizeSafeId(
        options?.isAdmin ? quote.createdBy || actor.uid : actor.uid,
        actor.uid
      ),
      createdByEmail: clampString(
        quote.createdByEmail || actor.email || 'admin@local',
        SCHEMA_LIMITS.EMAIL_MAX
      ),
      createdByName: clampString(quote.createdByName || actor.displayName, 100),
      deletedBy: sanitizeSafeId(actor.uid, currentUid),
      deletedByEmail: clampString(actor.email || 'admin@local', SCHEMA_LIMITS.EMAIL_MAX),
      deletedByName: clampString(actor.displayName, 100) || 'Kullanıcı',
      deletedAt: serverTimestamp(),
      payload: {
        quoteNumber: quote.quoteNumber,
        docType: quote.docType,
        status: quote.status,
        customerId: quote.customerId || '',
        customerName: quote.customerName,
        customerTaxOffice: quote.customerTaxOffice || '',
        customerTaxNumber: quote.customerTaxNumber || '',
        customerContactPerson: quote.customerContactPerson || '',
        customerPhone: quote.customerPhone || '',
        customerEmail: quote.customerEmail || '',
        customerAddress: quote.customerAddress || '',
        title: quote.title,
        issueDate: quote.issueDate || getTodayDateStr(),
        validUntilDate: quote.validUntilDate || '',
        currency: quote.currency || 'TRY',
        exchangeNote: quote.exchangeNote || '',
        deliveryTerms: quote.deliveryTerms || '',
        paymentTerms: quote.paymentTerms || '',
        warrantyTerms: quote.warrantyTerms || '',
        bankInfo: quote.bankInfo || '',
        notes: quote.notes || '',
        items: quote.items || [],
        subtotalAmount: quote.subtotalAmount || 0,
        discountTotal: quote.discountTotal || 0,
        vatTotal: quote.vatTotal || 0,
        grandTotal: quote.grandTotal || 0,
        linkedProjectId: quote.linkedProjectId || '',
        linkedProjectCode: quote.linkedProjectCode || '',
        orderConfirmedDate: quote.orderConfirmedDate || '',
      },
      chunkCount: 0,
      memberIds: members,
    });

    await deleteDoc(doc(db, 'salesQuotes', quote.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 5C. Tender Pricing Sheets (İhale Operasyonu Fiyat Çalışması)
export interface TenderPricingSheetInput {
  tenderId: string;
  tenderTrackingCode: string;
  tenderTitle: string;
  currency: CurrencyCode;
  annualFinancingRate: number;
  defaultDeliveryDays: number;
  vatFinancingBasis: VatFinancingBasis;
  notes: string;
  items: TenderPricingItem[];
}

function sanitizePricingItems(
  items: TenderPricingItem[],
  vatFinancingBasis: VatFinancingBasis
): TenderPricingItem[] {
  return (items || []).slice(0, 150).map((it, idx) =>
    computeTenderPricingItem(
      {
        id: clampString(it.id || `pi_${idx + 1}`, 64) || `pi_${idx + 1}`,
        productId: clampString(it.productId || '', 128),
        stockNumber: clampString(it.stockNumber || '', SCHEMA_LIMITS.STOCK_NUMBER_MAX),
        partNumber: clampString(it.partNumber || '', SCHEMA_LIMITS.PART_NUMBER_MAX),
        materialName:
          clampString(it.materialName || 'Teklif Kalemi', SCHEMA_LIMITS.MATERIAL_NAME_MAX) ||
          'Teklif Kalemi',
        supplierCompany: clampString(
          it.supplierCompany || '',
          SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX
        ),
        quantity: Math.max(0, Number(it.quantity) || 0),
        unit: clampString(it.unit || 'Adet', SCHEMA_LIMITS.UNIT_MAX) || 'Adet',
        unitCost: Math.max(0, Number(it.unitCost) || 0),
        profitRate: Math.max(0, Math.min(1000, Number(it.profitRate) || 0)),
        deliveryDays: Math.max(0, Math.min(3650, Math.round(Number(it.deliveryDays) || 0))),
        financingRate: Math.max(0, Math.min(500, Number(it.financingRate) || 0)),
        taxRate: Math.max(0, Math.min(500, Number(it.taxRate) || 0)),
        shippingAmount: Math.max(0, Number(it.shippingAmount) || 0),
        vatRate: Math.max(0, Math.min(100, Number(it.vatRate) || 0)),
        vatFinancing180Enabled: Boolean(it.vatFinancing180Enabled),
        vatFinancingRate: Math.max(0, Math.min(500, Number(it.vatFinancingRate) || 0)),
        notes: clampString(it.notes || '', 300),
      },
      vatFinancingBasis
    )
  );
}

export function subscribeTenderPricingSheets(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (sheets: TenderPricingSheet[]) => void
) {
  const path = 'tenderPricingSheets';
  const q = query(
    collection(db, 'tenderPricingSheets'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: TenderPricingSheet[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<TenderPricingSheet, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) =>
        (a.tenderTrackingCode || '').localeCompare(b.tenderTrackingCode || '', 'tr')
      );
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export interface BuildTenderPricingSheetPayloadParams {
  workspaceOwnerId: string;
  currentUid: string;
  input: TenderPricingSheetInput;
  memberIds?: string[];
  actor: ActorIdentity;
}

export function buildTenderPricingSheetPayload(
  params: BuildTenderPricingSheetPayloadParams
) {
  const validIdRegex = /^[a-zA-Z0-9_-]+$/;
  const currentUid = clampString(params.currentUid, 128);
  if (!currentUid || !validIdRegex.test(currentUid)) {
    throw new Error('Fiyat çalışması kaydetmek için geçerli aktif oturum UID gereklidir.');
  }
  const effectiveOwnerId = clampString(params.workspaceOwnerId || currentUid, 128);
  if (!validIdRegex.test(effectiveOwnerId)) {
    throw new Error('Geçersiz çalışma alanı sahip kimliği (ownerId).');
  }
  const tenderId = clampString(params.input.tenderId || '', 128);
  if (!tenderId || !validIdRegex.test(tenderId)) {
    throw new Error('Fiyat çalışması kaydetmek için geçerli bir ihale ID gereklidir.');
  }

  const sheetId = `prc_${tenderId}`;
  const basis: VatFinancingBasis =
    params.input.vatFinancingBasis === 'kdv_tutari' ? 'kdv_tutari' : 'maliyet';
  const currency = normalizeTenderCurrency(params.input.currency);
  const cleanItems = sanitizePricingItems(params.input.items, basis);
  const totals = summarizePricingItems(cleanItems);

  const createdByEmail = clampString(
    (params.actor.email || '').toLowerCase(),
    SCHEMA_LIMITS.EMAIL_MAX
  );
  const createdByName = clampString(
    params.actor.displayName || createdByEmail || 'Kullanıcı',
    100
  );

  const corePayload = {
    tenderTrackingCode: clampString(
      params.input.tenderTrackingCode || '',
      SCHEMA_LIMITS.TRACKING_CODE_MAX
    ),
    tenderTitle:
      clampString(params.input.tenderTitle || '', SCHEMA_LIMITS.TITLE_MAX) ||
      'İhale Fiyat Çalışması',
    currency,
    annualFinancingRate: Math.min(500, finiteNonNegNumber(params.input.annualFinancingRate)),
    defaultDeliveryDays: Math.min(
      3650,
      Math.round(finiteNonNegNumber(params.input.defaultDeliveryDays))
    ),
    vatFinancingBasis: basis,
    notes: clampString(params.input.notes || '', SCHEMA_LIMITS.NOTES_MAX),
    items: cleanItems,
    totalCost: finiteNonNegNumber(totals.totalCost),
    totalProfit: finiteNonNegNumber(totals.totalProfit),
    totalDeliveryFinancing: finiteNonNegNumber(totals.totalDeliveryFinancing),
    totalTaxes: finiteNonNegNumber(totals.totalTaxes),
    totalShipping: finiteNonNegNumber(totals.totalShipping),
    totalVatFinancing: finiteNonNegNumber(totals.totalVatFinancing),
    totalBidNet: finiteNonNegNumber(totals.totalBidNet),
    totalVat: finiteNonNegNumber(totals.totalVat),
    totalBidGross: finiteNonNegNumber(totals.totalBidGross),
    memberIds: buildMemberIds(effectiveOwnerId, params.memberIds, currentUid),
  };

  return {
    sheetId,
    effectiveOwnerId,
    tenderId,
    corePayload,
    createPayloadBase: {
      ownerId: effectiveOwnerId,
      tenderId,
      ...corePayload,
      createdBy: currentUid,
      createdByEmail,
      createdByName,
    },
    updatePayloadBase: {
      ...corePayload,
    },
  };
}

export async function saveTenderPricingSheet(
  workspaceOwnerId: string,
  input: TenderPricingSheetInput,
  memberIds?: string[],
  actor?: ActorIdentity,
  hasExistingSheet?: boolean
): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('Fiyat çalışması kaydetmek için aktif oturum gereklidir.');
  }
  if (!currentUser.emailVerified) {
    throw new Error('Fiyat çalışması kaydetmek için doğrulanmış e-posta adresi gereklidir.');
  }

  const resolvedActor = resolveActor(actor);
  const built = buildTenderPricingSheetPayload({
    workspaceOwnerId,
    currentUid: currentUser.uid,
    input,
    memberIds,
    actor: resolvedActor,
  });

  const path = `tenderPricingSheets/${built.sheetId}`;
  const sheetRef = doc(db, 'tenderPricingSheets', built.sheetId);

  const createPayload = {
    ...built.createPayloadBase,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const updatePayload = {
    ...built.updatePayloadBase,
    updatedAt: serverTimestamp(),
  };

  try {
    if (hasExistingSheet === true) {
      try {
        await updateDoc(sheetRef, updatePayload);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || '');
        if (msg.includes('not-found') || msg.includes('No document to update')) {
          await setDoc(sheetRef, createPayload);
        } else {
          throw err;
        }
      }
    } else {
      const existing = await getDoc(sheetRef);
      if (existing.exists()) {
        await updateDoc(sheetRef, updatePayload);
      } else {
        await setDoc(sheetRef, createPayload);
      }
    }
    return built.sheetId;
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    if (code.includes('permission-denied')) {
      console.error('[SaveTenderPricingSheet][RuleDiagnostic]', {
        targetProject: firebaseTargetInfo.projectId,
        targetDatabase: firebaseTargetInfo.firestoreDatabaseId,
        authUid: currentUser.uid,
        authEmail: currentUser.email,
        emailVerified: currentUser.emailVerified,
        ownerId: built.effectiveOwnerId,
        tenderId: built.tenderId,
        sheetId: built.sheetId,
        hasExistingSheet,
      });
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteTenderPricingSheet(
  currentUid: string,
  sheet: TenderPricingSheet,
  options?: { isAdmin?: boolean }
): Promise<void> {
  if (!options?.isAdmin && !isOwnRecord(sheet, currentUid)) {
    throw new Error('Başka bir kullanıcı tarafından oluşturulan fiyat çalışması silinemez.');
  }
  const path = `tenderPricingSheets/${sheet.id}`;
  try {
    await deleteDoc(doc(db, 'tenderPricingSheets', sheet.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// 6. Recycle Bin (Geri Dönüşüm Kutusu)
export function subscribeRecycleBin(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (items: RecycleBinItem[]) => void
) {
  const path = 'recycleBin';
  const q = query(
    collection(db, 'recycleBin'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: RecycleBinItem[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<RecycleBinItem, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const aSec =
          typeof (a.deletedAt as { seconds?: number } | undefined)?.seconds === 'number'
            ? (a.deletedAt as { seconds: number }).seconds
            : 0;
        const bSec =
          typeof (b.deletedAt as { seconds?: number } | undefined)?.seconds === 'number'
            ? (b.deletedAt as { seconds: number }).seconds
            : 0;
        return bSec - aSec;
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function downloadRecycleBinBlob(
  currentUid: string,
  workspaceOwnerId: string,
  item: RecycleBinItem
): Promise<Blob> {
  const path = `recycleBin/${item.id}/chunks`;
  const mimeType = String(item.payload?.mimeType || 'application/octet-stream');
  try {
    const q = query(
      collection(db, 'recycleBin', item.id, 'chunks'),
      ownerOrMemberFilter(currentUid, workspaceOwnerId)
    );
    const snap = await getDocs(q);
    const ordered = snap.docs
      .map((d) => d.data() as { index: number; data: string })
      .sort((a, b) => a.index - b.index)
      .map((c) => c.data);
    return assembleChunksToBlob(ordered, mimeType);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function permanentlyDeleteRecycleBinItem(
  currentUid: string,
  workspaceOwnerId: string,
  item: RecycleBinItem,
  options?: { isAdmin?: boolean }
): Promise<void> {
  if (!options?.isAdmin && item.deletedBy !== currentUid) {
    throw new Error('Geri dönüşüm kutusundan kalıcı silme işlemini yalnızca kaydı silen kullanıcı yapabilir.');
  }

  const path = `recycleBin/${item.id}`;
  try {
    const chunksCol = collection(db, 'recycleBin', item.id, 'chunks');
    const chunksSnap = await getDocs(
      options?.isAdmin
        ? chunksCol
        : query(chunksCol, ownerOrMemberFilter(currentUid, workspaceOwnerId))
    );
    if (!chunksSnap.empty) {
      await deleteRefsInBatches(chunksSnap.docs.map((c) => c.ref));
    }
    await deleteDoc(doc(db, 'recycleBin', item.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function emptyRecycleBin(
  currentUid: string,
  workspaceOwnerId: string,
  items: RecycleBinItem[],
  options?: { isAdmin?: boolean }
): Promise<number> {
  if (!options?.isAdmin) {
    throw new Error('Geri dönüşüm kutusunu tamamen boşaltma yetkisi yalnızca yöneticilere aittir.');
  }

  let deletedCount = 0;
  try {
    const trashSnap = await getDocs(
      query(collection(db, 'recycleBin'), where('ownerId', '==', workspaceOwnerId))
    );
    const idSet = new Set<string>(items.map((it) => it.id));
    trashSnap.docs.forEach((d) => idSet.add(d.id));

    const chunkRefs: DocumentReference[] = [];
    const itemRefs: DocumentReference[] = [];
    for (const id of idSet) {
      try {
        const chunksSnap = await getDocs(collection(db, 'recycleBin', id, 'chunks'));
        chunksSnap.docs.forEach((c) => chunkRefs.push(c.ref));
      } catch (err) {
        if (isQuotaExceededError(err)) throw err;
      }
      itemRefs.push(doc(db, 'recycleBin', id));
    }

    deletedCount += await deleteRefsInBatches(chunkRefs);
    deletedCount += await deleteRefsInBatches(itemRefs);
    return deletedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'recycleBin');
  }
}

export async function restoreRecycleBinItem(
  currentUid: string,
  workspaceOwnerId: string,
  item: RecycleBinItem,
  actor: ActorIdentity,
  existingTenders: Tender[],
  memberIds?: string[],
  options?: { isAdmin?: boolean }
): Promise<void> {
  if (!options?.isAdmin && item.deletedBy !== currentUid) {
    throw new Error('Geri yükleme işlemini yalnızca kaydı silen kullanıcı yapabilir.');
  }

  const resolvedActor = resolveActor(actor);
  const creatorFields = buildCreatorFields(resolvedActor);
  const members = buildMemberIds(workspaceOwnerId, memberIds || item.memberIds);
  const p = item.payload || {};

  if (item.entityType === 'tender_document') {
    const parentExists =
      existingTenders.some((t) => t.id === item.parentTenderId) ||
      (item.parentTenderId
        ? (await getDoc(doc(db, 'tenders', item.parentTenderId))).exists()
        : false);
    if (!parentExists) {
      throw new Error(
        'Bu dokümanın ait olduğu ihale kaydı henüz geri yüklenmemiş. Lütfen önce ilgili ihaleyi geri yükleyin.'
      );
    }
  }

  const path = `recycleBin/${item.id}`;
  try {
    if (item.entityType === 'tender') {
      const existingSnap = await getDoc(doc(db, 'tenders', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('ih') : item.originalId;
      await setDoc(doc(db, 'tenders', targetId), {
        ownerId: workspaceOwnerId,
        trackingCode: clampString(
          String(p.trackingCode || item.parentTenderCode || 'IH-RESTORE'),
          SCHEMA_LIMITS.TRACKING_CODE_MAX
        ),
        ikn: clampString(String(p.ikn || ''), SCHEMA_LIMITS.IKN_MAX),
        title: clampString(String(p.title || item.title), SCHEMA_LIMITS.TITLE_MAX),
        authority: clampString(
          String(p.authority || 'Kurum'),
          SCHEMA_LIMITS.AUTHORITY_MAX
        ),
        tenderDate: String(p.tenderDate || getTodayDateStr()),
        tenderTime: normalizeTenderTime(String(p.tenderTime || '10:00')),
        location: clampString(String(p.location || ''), SCHEMA_LIMITS.LOCATION_MAX),
        procurementType: String(p.procurementType || 'acik_ihale'),
        estimatedAmount: Math.max(0, Number(p.estimatedAmount) || 0),
        bidBondAmount: Math.max(0, Number(p.bidBondAmount) || 0),
        currency: String(p.currency || 'TRY'),
        status: String(p.status || 'hazirlik'),
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
        checklist: (p.checklist as TenderChecklist) || { ...DEFAULT_CHECKLIST },
        winnerCompany: clampString(String(p.winnerCompany || ''), SCHEMA_LIMITS.WINNER_COMPANY_MAX),
        winningPrice: Math.max(0, Number(p.winningPrice) || 0),
        winningCurrency: String(p.winningCurrency || ''),
        lossReason: String(p.lossReason || ''),
        lossDetail: clampString(String(p.lossDetail || ''), SCHEMA_LIMITS.LOSS_DETAIL_MAX),
        resultDate: clampString(String(p.resultDate || ''), 10),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'tender_document') {
      const chunksSnap = await getDocs(
        query(
          collection(db, 'recycleBin', item.id, 'chunks'),
          ownerOrMemberFilter(currentUid, workspaceOwnerId)
        )
      );
      const orderedChunks = chunksSnap.docs
        .map((c) => ({ ref: c.ref, data: c.data() as { index: number; data: string } }))
        .sort((a, b) => a.data.index - b.data.index);

      const existingSnap = await getDoc(
        doc(db, 'tenders', item.parentTenderId, 'documents', item.originalId)
      );
      const targetDocId = existingSnap.exists() ? makeSafeId('doc') : item.originalId;

      await setDoc(doc(db, 'tenders', item.parentTenderId, 'documents', targetDocId), {
        ownerId: workspaceOwnerId,
        tenderId: item.parentTenderId,
        name: clampString(String(p.name || item.title), SCHEMA_LIMITS.DOC_NAME_MAX) || 'Belge',
        category: String(p.category || 'diger'),
        mimeType: clampString(String(p.mimeType || 'application/octet-stream'), 120),
        sizeBytes: Math.max(1, Number(p.sizeBytes) || 1),
        chunkCount: Math.max(1, orderedChunks.length),
        sha256: String(p.sha256 || '').padEnd(64, '0').slice(0, 64),
        verified: Boolean(p.verified),
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.DOC_NOTES_MAX),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (orderedChunks.length > 0) {
        const copyBatch = writeBatch(db);
        orderedChunks.forEach((chunkItem, idx) => {
          const chunkRef = doc(
            db,
            'tenders',
            item.parentTenderId,
            'documents',
            targetDocId,
            'chunks',
            `c_${idx}`
          );
          copyBatch.set(chunkRef, {
            ownerId: workspaceOwnerId,
            docId: targetDocId,
            index: chunkItem.data.index ?? idx,
            data: chunkItem.data.data,
            memberIds: members,
            ...creatorFields,
            createdAt: serverTimestamp(),
          });
        });
        await copyBatch.commit();

        const delBatch = writeBatch(db);
        orderedChunks.forEach((chunkItem) => delBatch.delete(chunkItem.ref));
        await delBatch.commit();
      }
    } else if (item.entityType === 'company_vault') {
      const chunksSnap = await getDocs(
        query(
          collection(db, 'recycleBin', item.id, 'chunks'),
          ownerOrMemberFilter(currentUid, workspaceOwnerId)
        )
      );
      const orderedChunks = chunksSnap.docs
        .map((c) => ({ ref: c.ref, data: c.data() as { index: number; data: string } }))
        .sort((a, b) => a.data.index - b.data.index);

      const existingSnap = await getDoc(doc(db, 'companyVault', item.originalId));
      const targetDocId = existingSnap.exists() ? makeSafeId('cv') : item.originalId;

      await setDoc(doc(db, 'companyVault', targetDocId), {
        ownerId: workspaceOwnerId,
        name:
          clampString(String(p.name || item.title), SCHEMA_LIMITS.DOC_NAME_MAX) ||
          'Kurumsal Evrak',
        category: String(p.category || 'diger'),
        mimeType: clampString(String(p.mimeType || 'application/octet-stream'), 120),
        sizeBytes: Math.max(1, Number(p.sizeBytes) || 1),
        chunkCount: Math.max(1, orderedChunks.length),
        sha256: String(p.sha256 || '').padEnd(64, '0').slice(0, 64),
        expiryDate: String(p.expiryDate || ''),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (orderedChunks.length > 0) {
        const copyBatch = writeBatch(db);
        orderedChunks.forEach((chunkItem, idx) => {
          const chunkRef = doc(db, 'companyVault', targetDocId, 'chunks', `c_${idx}`);
          copyBatch.set(chunkRef, {
            ownerId: workspaceOwnerId,
            docId: targetDocId,
            index: chunkItem.data.index ?? idx,
            data: chunkItem.data.data,
            memberIds: members,
            ...creatorFields,
            createdAt: serverTimestamp(),
          });
        });
        await copyBatch.commit();

        const delBatch = writeBatch(db);
        orderedChunks.forEach((chunkItem) => delBatch.delete(chunkItem.ref));
        await delBatch.commit();
      }
    } else if (item.entityType === 'bid_product') {
      const existingSnap = await getDoc(doc(db, 'bidProducts', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('prd') : item.originalId;
      const rawTenderId = String(p.tenderId || '');
      const hasLinkedTender =
        rawTenderId !== '' &&
        (existingTenders.some((t) => t.id === rawTenderId) ||
          (await getDoc(doc(db, 'tenders', rawTenderId))).exists());

      await setDoc(doc(db, 'bidProducts', targetId), {
        ownerId: workspaceOwnerId,
        tenderId: hasLinkedTender ? rawTenderId : '',
        tenderTrackingCode: hasLinkedTender
          ? clampString(String(p.tenderTrackingCode || ''), SCHEMA_LIMITS.TRACKING_CODE_MAX)
          : '',
        stockNumber: clampString(String(p.stockNumber || ''), SCHEMA_LIMITS.STOCK_NUMBER_MAX),
        partNumber: clampString(String(p.partNumber || ''), SCHEMA_LIMITS.PART_NUMBER_MAX),
        materialName: clampString(
          String(p.materialName || item.title),
          SCHEMA_LIMITS.MATERIAL_NAME_MAX
        ),
        supplierCompany: clampString(
          String(p.supplierCompany || 'Tedarikçi'),
          SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX
        ),
        priceDate: clampString(String(p.priceDate || ''), 10),
        offeredSalePrice: Math.max(0, Number(p.offeredSalePrice) || 0),
        currency: String(p.currency || 'TRY'),
        purchaseDate: clampString(String(p.purchaseDate || ''), 10),
        quotedDate: clampString(String(p.quotedDate || ''), 10),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'accounting_company') {
      const existingSnap = await getDoc(doc(db, 'accountingCompanies', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('car') : item.originalId;
      await setDoc(doc(db, 'accountingCompanies', targetId), {
        ownerId: workspaceOwnerId,
        name:
          clampString(String(p.name || item.title), SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) ||
          'Cari Firma',
        companyType: (p.companyType as AccountingCompanyType) || 'tedarikci',
        taxOffice: clampString(String(p.taxOffice || ''), SCHEMA_LIMITS.TAX_OFFICE_MAX),
        taxNumber: clampString(String(p.taxNumber || ''), SCHEMA_LIMITS.TAX_NUMBER_MAX),
        contactPerson: clampString(String(p.contactPerson || ''), SCHEMA_LIMITS.PERSON_MAX),
        phone: clampString(String(p.phone || ''), SCHEMA_LIMITS.PHONE_MAX),
        email: clampString(String(p.email || ''), SCHEMA_LIMITS.EMAIL_MAX),
        address: clampString(String(p.address || ''), SCHEMA_LIMITS.ADDRESS_MAX),
        iban: clampString(String(p.iban || ''), SCHEMA_LIMITS.IBAN_MAX),
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'accounting_entry') {
      const existingSnap = await getDoc(doc(db, 'accountingEntries', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('muh') : item.originalId;
      const rawTenderId = String(p.tenderId || '');
      const hasLinkedTender =
        rawTenderId !== '' &&
        (existingTenders.some((t) => t.id === rawTenderId) ||
          (await getDoc(doc(db, 'tenders', rawTenderId))).exists());

      await setDoc(doc(db, 'accountingEntries', targetId), {
        ownerId: workspaceOwnerId,
        entryType: (p.entryType as AccountingEntryType) || 'alis_faturasi',
        category: sanitizeAccountingCategory(
          String(p.category || ''),
          (p.entryType as AccountingEntryType) || 'alis_faturasi'
        ),
        accountId: normalizeOptionalDocId(String(p.accountId || '')),
        accountName: clampString(String(p.accountName || ''), SCHEMA_LIMITS.ACCOUNT_NAME_MAX),
        companyId: clampString(String(p.companyId || ''), 128),
        companyName:
          clampString(String(p.companyName || 'Firma'), SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) ||
          'Firma',
        invoiceNo: clampString(String(p.invoiceNo || ''), SCHEMA_LIMITS.INVOICE_NO_MAX),
        title:
          clampString(String(p.title || item.title), SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) ||
          'Muhasebe Kaydı',
        stockNumber: clampString(String(p.stockNumber || ''), SCHEMA_LIMITS.STOCK_NUMBER_MAX),
        partNumber: clampString(String(p.partNumber || ''), SCHEMA_LIMITS.PART_NUMBER_MAX),
        quantity: Math.max(0, Number(p.quantity) || 0),
        unit: clampString(String(p.unit || 'Adet'), SCHEMA_LIMITS.UNIT_MAX) || 'Adet',
        unitPrice: Math.max(0, Number(p.unitPrice) || 0),
        vatRate: Math.max(0, Math.min(100, Number(p.vatRate) || 0)),
        subtotalAmount: Math.max(0, Number(p.subtotalAmount) || 0),
        vatAmount: Math.max(0, Number(p.vatAmount) || 0),
        totalAmount: Math.max(0, Number(p.totalAmount) || 0),
        paidAmount: Math.max(0, Number(p.paidAmount) || 0),
        currency: String(p.currency || 'TRY'),
        entryDate: String(p.entryDate || getTodayDateStr()),
        dueDate: clampString(String(p.dueDate || ''), 10),
        paymentMethod: (p.paymentMethod as AccountingPaymentMethod) || 'banka_havale',
        paymentStatus: (p.paymentStatus as AccountingPaymentStatus) || 'bekliyor',
        tenderId: hasLinkedTender ? rawTenderId : '',
        tenderTrackingCode: hasLinkedTender
          ? clampString(String(p.tenderTrackingCode || ''), SCHEMA_LIMITS.TRACKING_CODE_MAX)
          : '',
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'accounting_cheque') {
      const existingSnap = await getDoc(doc(db, 'accountingCheques', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('cek') : item.originalId;
      const rawTenderId = String(p.tenderId || '');
      const hasLinkedTender =
        rawTenderId !== '' &&
        (existingTenders.some((t) => t.id === rawTenderId) ||
          (await getDoc(doc(db, 'tenders', rawTenderId))).exists());

      await setDoc(doc(db, 'accountingCheques', targetId), {
        ownerId: workspaceOwnerId,
        direction: (p.direction as AccountingChequeDirection) || 'alinan',
        chequeNo: clampString(String(p.chequeNo || 'CEK-01'), SCHEMA_LIMITS.CHEQUE_NO_MAX),
        bankName: clampString(String(p.bankName || 'Banka'), SCHEMA_LIMITS.BANK_NAME_MAX),
        branchName: clampString(String(p.branchName || ''), SCHEMA_LIMITS.BRANCH_NAME_MAX),
        drawerName: clampString(String(p.drawerName || ''), SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX),
        companyId: clampString(String(p.companyId || ''), 128),
        companyName:
          clampString(String(p.companyName || 'Firma'), SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) ||
          'Firma',
        endorsedTo: clampString(String(p.endorsedTo || ''), SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX),
        issueDate: clampString(String(p.issueDate || ''), 10),
        dueDate: String(p.dueDate || getTodayDateStr()),
        amount: Math.max(0, Number(p.amount) || 0),
        currency: String(p.currency || 'TRY'),
        status: (p.status as AccountingChequeStatus) || 'portfoyde',
        tenderId: hasLinkedTender ? rawTenderId : '',
        tenderTrackingCode: hasLinkedTender
          ? clampString(String(p.tenderTrackingCode || ''), SCHEMA_LIMITS.TRACKING_CODE_MAX)
          : '',
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'accounting_account') {
      const existingSnap = await getDoc(doc(db, 'accountingAccounts', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('hes') : item.originalId;
      await setDoc(doc(db, 'accountingAccounts', targetId), {
        ownerId: workspaceOwnerId,
        name: clampString(String(p.name || item.title), SCHEMA_LIMITS.ACCOUNT_NAME_MAX) || 'Hesap',
        accountType: (p.accountType as AccountingAccountType) || 'kasa',
        currency: normalizeCurrencyCode(String(p.currency || 'TRY')),
        openingBalance: Number(p.openingBalance) || 0,
        creditLimit: Math.max(0, Number(p.creditLimit) || 0),
        bankName: clampString(String(p.bankName || ''), SCHEMA_LIMITS.BANK_NAME_MAX),
        iban: clampString(String(p.iban || ''), SCHEMA_LIMITS.IBAN_MAX),
        isDefault: Boolean(p.isDefault),
        lastCountedBalance: Number(p.lastCountedBalance) || 0,
        lastCountedAt: clampString(String(p.lastCountedAt || ''), 10),
        lastCountDiff: Number(p.lastCountDiff) || 0,
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'accounting_transfer') {
      const existingSnap = await getDoc(doc(db, 'accountingTransfers', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('vrm') : item.originalId;
      await setDoc(doc(db, 'accountingTransfers', targetId), {
        ownerId: workspaceOwnerId,
        fromAccountId: normalizeOptionalDocId(String(p.fromAccountId || '')) || 'acc_from',
        fromAccountName: clampString(String(p.fromAccountName || 'Kaynak'), SCHEMA_LIMITS.ACCOUNT_NAME_MAX),
        toAccountId: normalizeOptionalDocId(String(p.toAccountId || '')) || 'acc_to',
        toAccountName: clampString(String(p.toAccountName || 'Hedef'), SCHEMA_LIMITS.ACCOUNT_NAME_MAX),
        amount: Math.max(0.01, Number(p.amount) || 1),
        feeAmount: Math.max(0, Number(p.feeAmount) || 0),
        currency: normalizeCurrencyCode(String(p.currency || 'TRY')),
        transferDate: String(p.transferDate || getTodayDateStr()),
        description: clampString(String(p.description || ''), 200),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'accounting_recurring') {
      const existingSnap = await getDoc(doc(db, 'accountingRecurring', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('dzn') : item.originalId;
      await setDoc(doc(db, 'accountingRecurring', targetId), {
        ownerId: workspaceOwnerId,
        direction: (p.direction as AccountingRecurringDirection) || 'gider',
        title: clampString(String(p.title || item.title), SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Düzenli Plan',
        category: sanitizeAccountingCategory(String(p.category || '')),
        companyId: normalizeOptionalDocId(String(p.companyId || '')),
        companyName: clampString(String(p.companyName || 'Firma'), SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) || 'Firma',
        accountId: normalizeOptionalDocId(String(p.accountId || '')),
        accountName: clampString(String(p.accountName || ''), SCHEMA_LIMITS.ACCOUNT_NAME_MAX),
        amount: Math.max(0, Number(p.amount) || 0),
        vatRate: Math.max(0, Math.min(100, Number(p.vatRate) || 0)),
        currency: normalizeCurrencyCode(String(p.currency || 'TRY')),
        frequency: (p.frequency as AccountingRecurringFrequency) || 'aylik',
        nextDueDate: String(p.nextDueDate || getTodayDateStr()),
        lastPaidDate: clampString(String(p.lastPaidDate || ''), 10),
        remainingInstallments: Math.max(0, Math.floor(Number(p.remainingInstallments) || 0)),
        paymentMethod: (p.paymentMethod as AccountingPaymentMethod) || 'banka_havale',
        isActive: p.isActive !== false,
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'accounting_goal') {
      const existingSnap = await getDoc(doc(db, 'accountingGoals', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('hdf') : item.originalId;
      await setDoc(doc(db, 'accountingGoals', targetId), {
        ownerId: workspaceOwnerId,
        goalType: (p.goalType as AccountingGoalType) || 'butce_limiti',
        title: clampString(String(p.title || item.title), SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Hedef',
        category: sanitizeAccountingCategory(String(p.category || '')),
        linkedAccountId: normalizeOptionalDocId(String(p.linkedAccountId || '')),
        targetAmount: Math.max(1, Number(p.targetAmount) || 1),
        currentAmount: Math.max(0, Number(p.currentAmount) || 0),
        currency: normalizeCurrencyCode(String(p.currency || 'TRY')),
        targetDate: clampString(String(p.targetDate || ''), 10),
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'project') {
      const existingSnap = await getDoc(doc(db, 'projects', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('prj') : item.originalId;
      const rawTenderId = String(p.tenderId || '');
      const hasLinkedTender =
        rawTenderId !== '' &&
        (existingTenders.some((t) => t.id === rawTenderId) ||
          (await getDoc(doc(db, 'tenders', rawTenderId))).exists());

      await setDoc(doc(db, 'projects', targetId), {
        ownerId: workspaceOwnerId,
        projectCode:
          clampString(String(p.projectCode || item.parentTenderCode || 'PRJ-RESTORE'), SCHEMA_LIMITS.PROJECT_CODE_MAX) ||
          'PRJ-RESTORE',
        tenderId: hasLinkedTender ? rawTenderId : '',
        tenderTrackingCode: hasLinkedTender
          ? clampString(String(p.tenderTrackingCode || ''), SCHEMA_LIMITS.TRACKING_CODE_MAX)
          : '',
        quoteId: clampString(String(p.quoteId || ''), 128),
        quoteNumber: clampString(String(p.quoteNumber || ''), SCHEMA_LIMITS.QUOTE_NUMBER_MAX),
        title: clampString(String(p.title || item.title), SCHEMA_LIMITS.TITLE_MAX) || 'Proje',
        authority: clampString(String(p.authority || 'Kurum'), SCHEMA_LIMITS.AUTHORITY_MAX) || 'Kurum',
        contractAmount: Math.max(0, Number(p.contractAmount) || 0),
        currency: String(p.currency || 'TRY'),
        startDate: String(p.startDate || getTodayDateStr()),
        endDate: clampString(String(p.endDate || ''), 10),
        status: (p.status as ProjectStatus) || 'aktif',
        ...normalizeProjectManagers(
          Array.isArray(p.managers) ? (p.managers as ProjectManagerEntry[]) : [],
          {
            uid: String(p.managerUid || currentUid),
            email: String(p.managerEmail || resolvedActor.email),
            displayName: String(p.managerName || resolvedActor.displayName),
          }
        ),
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'sales_quote') {
      const existingSnap = await getDoc(doc(db, 'salesQuotes', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('tkl') : item.originalId;
      const cleanItems = sanitizeSalesQuoteItems((p.items as SalesQuoteItem[]) || []);

      await setDoc(doc(db, 'salesQuotes', targetId), {
        ownerId: workspaceOwnerId,
        quoteNumber:
          clampString(String(p.quoteNumber || item.parentTenderCode || 'TKL-RESTORE'), SCHEMA_LIMITS.QUOTE_NUMBER_MAX) ||
          'TKL-RESTORE',
        docType: (p.docType as SalesQuoteDocType) || 'teklif',
        status: (p.status as SalesQuoteStatus) || 'taslak',
        customerId: clampString(String(p.customerId || ''), 128),
        customerName:
          clampString(String(p.customerName || 'Müşteri Firma'), SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) ||
          'Müşteri Firma',
        customerTaxOffice: clampString(String(p.customerTaxOffice || ''), SCHEMA_LIMITS.TAX_OFFICE_MAX),
        customerTaxNumber: clampString(String(p.customerTaxNumber || ''), SCHEMA_LIMITS.TAX_NUMBER_MAX),
        customerContactPerson: clampString(String(p.customerContactPerson || ''), SCHEMA_LIMITS.PERSON_MAX),
        customerPhone: clampString(String(p.customerPhone || ''), SCHEMA_LIMITS.PHONE_MAX),
        customerEmail: clampString(String(p.customerEmail || ''), SCHEMA_LIMITS.EMAIL_MAX),
        customerAddress: clampString(String(p.customerAddress || ''), SCHEMA_LIMITS.ADDRESS_MAX),
        title: clampString(String(p.title || item.title), SCHEMA_LIMITS.TITLE_MAX) || 'Teklif / Proforma',
        issueDate: String(p.issueDate || getTodayDateStr()),
        validUntilDate: clampString(String(p.validUntilDate || ''), 10),
        currency: String(p.currency || 'TRY'),
        exchangeNote: clampString(String(p.exchangeNote || ''), 200),
        deliveryTerms: clampString(String(p.deliveryTerms || ''), 300),
        paymentTerms: clampString(String(p.paymentTerms || ''), 300),
        warrantyTerms: clampString(String(p.warrantyTerms || ''), 300),
        bankInfo: clampString(String(p.bankInfo || ''), 300),
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
        items: cleanItems,
        subtotalAmount: Math.max(0, Number(p.subtotalAmount) || 0),
        discountTotal: Math.max(0, Number(p.discountTotal) || 0),
        vatTotal: Math.max(0, Number(p.vatTotal) || 0),
        grandTotal: Math.max(0, Number(p.grandTotal) || 0),
        linkedProjectId: clampString(String(p.linkedProjectId || ''), 128),
        linkedProjectCode: clampString(String(p.linkedProjectCode || ''), SCHEMA_LIMITS.PROJECT_CODE_MAX),
        orderConfirmedDate: clampString(String(p.orderConfirmedDate || ''), 10),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (item.entityType === 'project_transaction') {
      const parentProjectId = String(p.projectId || '');
      if (!parentProjectId) {
        throw new Error('Bu işlemin bağlı olduğu proje bilgisi bulunamadı.');
      }
      const parentProjectSnap = await getDoc(doc(db, 'projects', parentProjectId));
      if (!parentProjectSnap.exists()) {
        throw new Error(
          'Bu işlemin ait olduğu proje henüz geri yüklenmemiş. Lütfen önce ilgili projeyi geri yükleyin.'
        );
      }
      const existingSnap = await getDoc(doc(db, 'projectTransactions', item.originalId));
      const targetId = existingSnap.exists() ? makeSafeId('ptx') : item.originalId;
      const rawTenderId = String(p.tenderId || '');
      const hasLinkedTender =
        rawTenderId !== '' &&
        (existingTenders.some((t) => t.id === rawTenderId) ||
          (await getDoc(doc(db, 'tenders', rawTenderId))).exists());

      await setDoc(doc(db, 'projectTransactions', targetId), {
        ownerId: workspaceOwnerId,
        projectId: parentProjectId,
        projectCode: clampString(String(p.projectCode || ''), SCHEMA_LIMITS.PROJECT_CODE_MAX),
        projectTitle: clampString(String(p.projectTitle || ''), SCHEMA_LIMITS.TITLE_MAX),
        tenderId: hasLinkedTender ? rawTenderId : '',
        tenderTrackingCode: hasLinkedTender
          ? clampString(String(p.tenderTrackingCode || ''), SCHEMA_LIMITS.TRACKING_CODE_MAX)
          : '',
        txType: (p.txType as ProjectTransactionType) || 'gider',
        category: clampString(String(p.category || ''), SCHEMA_LIMITS.PROJECT_CATEGORY_MAX) || 'Diğer Gelir / Gider',
        companyId: clampString(String(p.companyId || ''), 128),
        companyName:
          clampString(String(p.companyName || 'Firma'), SCHEMA_LIMITS.SUPPLIER_COMPANY_MAX) ||
          'Firma',
        invoiceNo: clampString(String(p.invoiceNo || ''), SCHEMA_LIMITS.INVOICE_NO_MAX),
        title: clampString(String(p.title || item.title), SCHEMA_LIMITS.ACCOUNTING_TITLE_MAX) || 'Proje İşlemi',
        vatRate: Math.max(0, Math.min(100, Number(p.vatRate) || 0)),
        subtotalAmount: Math.max(0, Number(p.subtotalAmount) || 0),
        vatAmount: Math.max(0, Number(p.vatAmount) || 0),
        totalAmount: Math.max(0, Number(p.totalAmount) || 0),
        paidAmount: Math.max(0, Number(p.paidAmount) || 0),
        currency: String(p.currency || 'TRY'),
        txDate: String(p.txDate || getTodayDateStr()),
        dueDate: clampString(String(p.dueDate || ''), 10),
        paymentMethod: (p.paymentMethod as AccountingPaymentMethod) || 'banka_havale',
        paymentStatus: (p.paymentStatus as AccountingPaymentStatus) || 'bekliyor',
        notes: clampString(String(p.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
        memberIds: members,
        ...creatorFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await deleteDoc(doc(db, 'recycleBin', item.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Optional Sample Scenario Loader (triggered explicitly by user)
async function uploadTextSampleToTender(
  workspaceOwnerId: string,
  tenderId: string,
  filename: string,
  category: TenderDocCategory,
  content: string,
  verified: boolean,
  memberIds?: string[],
  actor?: ActorIdentity
) {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(content);
  const sha256 = await computeSha256(bytes.buffer);
  const base64 = btoa(unescape(encodeURIComponent(content)));
  const docId = makeSafeId('doc');
  const members = buildMemberIds(workspaceOwnerId, memberIds);
  const creatorFields = buildCreatorFields(actor);

  await setDoc(doc(db, 'tenders', tenderId, 'documents', docId), {
    ownerId: workspaceOwnerId,
    tenderId,
    name: filename,
    category,
    mimeType: 'text/plain;charset=utf-8',
    sizeBytes: bytes.byteLength,
    chunkCount: 1,
    sha256,
    verified,
    notes: 'Örnek ihale dokümanı',
    memberIds: members,
    ...creatorFields,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await setDoc(doc(db, 'tenders', tenderId, 'documents', docId, 'chunks', 'c_0'), {
    ownerId: workspaceOwnerId,
    docId,
    index: 0,
    data: base64,
    memberIds: members,
    ...creatorFields,
    createdAt: serverTimestamp(),
  });
}

export async function loadSampleTenderScenario(
  workspaceOwnerId: string,
  existingTenders: Tender[],
  userEmail: string,
  memberIds?: string[]
): Promise<void> {
  const today = getTodayDateStr();
  const inFiveDays = addDaysToDateStr(today, 5);
  const inTwelveDays = addDaysToDateStr(today, 12);

  await saveCompanyProfile(
    workspaceOwnerId,
    {
      companyName: 'Anadolu Altyapı ve Mühendislik A.Ş.',
      taxOffice: 'Çankaya Vergi Dairesi',
      taxNumber: '4820193746',
      authorizedPerson: 'Kemal Yılmaz',
      phone: '+90 312 440 12 80',
      email: userEmail || 'ihale@anadolumuhendislik.com.tr',
      defaultReminderDays: 3,
    },
    memberIds
  );

  const codeToday = generateSyncedTrackingCode(today, existingTenders);
  const t1 = await createTender(
    workspaceOwnerId,
    {
      trackingCode: codeToday,
      ikn: '2026/1184920',
      title: 'Merkez Yerleşke Enerji Altyapısı ve Trafo Yenileme İşi',
      authority: 'T.C. Ankara Büyükşehir Belediyesi Fen İşleri Dairesi',
      tenderDate: today,
      tenderTime: '14:30',
      location: 'EKAP Üzerinden E-Teklif / İhale Komisyonu Kat 4',
      procurementType: 'acik_ihale',
      estimatedAmount: 4850000,
      bidBondAmount: 145500,
      currency: 'TRY',
      status: 'onay_bekliyor',
      notes: 'Geçici teminat mektubu EKAP üzerinden teyit edildi. Zeyilname 1 kontrol edildi.',
      checklist: {
        idariSartname: true,
        teknikSartname: true,
        birimFiyat: true,
        geciciTeminat: true,
        imzaSirkuleri: true,
        teklifMektubu: false,
      },
    },
    memberIds
  );

  await uploadTextSampleToTender(
    workspaceOwnerId,
    t1,
    'Idari_Sartname_Ozeti_2026_1184920.txt',
    'idari_sartname',
    `İKN: 2026/1184920\nKurum: Ankara Büyükşehir Belediyesi\nİhale Saati: 14:30\nGeçici Teminat Oranı: %3 (145.500 TRY)\nİş Bitirme Şartı: Teklif bedelinin %60'ı`,
    true,
    memberIds
  );
  await uploadTextSampleToTender(
    workspaceOwnerId,
    t1,
    'Gecici_Teminat_Teyit_Referans.txt',
    'gecici_teminat',
    `Elektronik Geçici Teminat Mektubu Referans No: TR-GTM-2026-994812\nTutar: 145.500,00 TRY\nVade: İhale tarihinden itibaren 120 gün`,
    true,
    memberIds
  );

  const code2 = generateSyncedTrackingCode(inFiveDays, existingTenders);
  await createTender(
    workspaceOwnerId,
    {
      trackingCode: code2,
      ikn: '2026/1203415',
      title: 'Bölge Hastanesi Mekanik Tesisat ve İklimlendirme Bakım İhalesi',
      authority: 'İl Sağlık Müdürlüğü Satınalma Birimi',
      tenderDate: inFiveDays,
      tenderTime: '10:30',
      location: 'İl Sağlık Müdürlüğü Toplantı Salonu B Blok',
      procurementType: 'acik_ihale',
      estimatedAmount: 2150000,
      bidBondAmount: 64500,
      currency: 'TRY',
      status: 'hazirlik',
      notes: 'Keşif özeti metrajları teknik ekiple teyit edilecek.',
      checklist: {
        idariSartname: true,
        teknikSartname: false,
        birimFiyat: false,
        geciciTeminat: false,
        imzaSirkuleri: true,
        teklifMektubu: false,
      },
    },
    memberIds
  );

  const code3 = generateSyncedTrackingCode(inTwelveDays, existingTenders);
  await createTender(
    workspaceOwnerId,
    {
      trackingCode: code3,
      ikn: '2026/1219804',
      title: 'Organize Sanayi Bölgesi Fiber Optik ve Güvenlik Altyapısı',
      authority: 'OSTİM OSB Yönetim Kurulu Başkanlığı',
      tenderDate: inTwelveDays,
      tenderTime: '11:00',
      location: 'OSTİM İdari Bina İhale Salonu',
      procurementType: 'belli_istekliler',
      estimatedAmount: 120000,
      bidBondAmount: 3600,
      currency: 'USD',
      status: 'hazirlik',
      notes: 'Ön yeterlik dosyası tamamlandı, teknik teklif hazırlanıyor.',
      checklist: {
        idariSartname: true,
        teknikSartname: true,
        birimFiyat: false,
        geciciTeminat: false,
        imzaSirkuleri: true,
        teklifMektubu: false,
      },
    },
    memberIds
  );

  await createBidProduct(
    workspaceOwnerId,
    {
      tenderId: t1,
      tenderTrackingCode: codeToday,
      stockNumber: 'STK-630-TRF',
      partNumber: 'PN-ABB-630KVA',
      materialName: '630 kVA 34.5/0.4 kV Yağlı Tip Dağıtım Trafosu',
      supplierCompany: 'Beta Elektromekanik San. ve Tic. A.Ş.',
      priceDate: addDaysToDateStr(today, -3),
      offeredSalePrice: 1485000,
      currency: 'TRY',
      purchaseDate: addDaysToDateStr(today, -2),
      quotedDate: today,
    },
    memberIds
  );

  await createBidProduct(
    workspaceOwnerId,
    {
      tenderId: t1,
      tenderTrackingCode: codeToday,
      stockNumber: 'STK-240-XLPE',
      partNumber: 'PN-HES-3X240',
      materialName: '3x240/25 mm² 36 kV XLPE Yeraltı Güç Kablosu (1000 m)',
      supplierCompany: 'Anadolu Kablo ve İletken A.Ş.',
      priceDate: addDaysToDateStr(today, -4),
      offeredSalePrice: 920000,
      currency: 'TRY',
      purchaseDate: addDaysToDateStr(today, -1),
      quotedDate: today,
    },
    memberIds
  );
}

export async function saveTenderAnalysis(params: {
  workspaceOwnerId: string;
  tenderId: string;
  actor: ActorIdentity;
  mode: 'summary' | 'products';
  result: Record<string, unknown>;
  preferenceNote?: string;
  memberIds?: string[];
}): Promise<string> {
  const id = makeSafeId('analysis');
  const path = `tenders/${params.tenderId}/analyses/${id}`;
  const cleanResult = JSON.parse(JSON.stringify(params.result || {})) as Record<
    string,
    unknown
  >;

  try {
    await setDoc(doc(db, path), {
      id,
      ownerId: params.workspaceOwnerId,
      tenderId: params.tenderId,
      mode: params.mode,
      result: cleanResult,
      preferenceNote: params.preferenceNote?.trim().slice(0, 2000) || '',
      memberIds: buildMemberIds(params.workspaceOwnerId, params.memberIds),
      ...buildCreatorFields(params.actor),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeTenderAnalyses(
  workspaceOwnerId: string,
  tenderId: string,
  onData: (analyses: SavedTenderAnalysis[]) => void,
  onError?: (error: Error) => void
) {
  const path = `tenders/${tenderId}/analyses`;

  const q = query(
    collection(db, 'tenders', tenderId, 'analyses'),
    where('ownerId', '==', workspaceOwnerId),
    limit(50)
  );

  return onSnapshot(
    q,
    (snap) => {
      const items: SavedTenderAnalysis[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<SavedTenderAnalysis, 'id'>),
        id: d.id,
      }));

      items.sort(
        (a, b) =>
          (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)
      );

      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}

// =========================================================================
// 9. İşlem Kaydı (Audit Logs) & Çalışma Alanı Ekip Dizini (Workspace Members)
// =========================================================================

const CHECKLIST_FIELD_LABELS: Record<keyof TenderChecklist, string> = {
  idariSartname: 'İdari Şartname',
  teknikSartname: 'Teknik Şartname',
  teklifMektubu: 'Teklif Mektubu',
  geciciTeminat: 'Geçici Teminat',
  imzaSirkuleri: 'İmza Sirküleri',
  birimFiyat: 'Birim Fiyat',
};

function fmtVal(val: unknown): string {
  if (val === undefined || val === null || val === '') return '-';
  return clampString(String(val), 240);
}

function computeTenderChanges(
  before: Partial<Tender> | null,
  after: Partial<Tender>
): AuditLogChange[] {
  const changes: AuditLogChange[] = [];
  const push = (field: string, label: string, oldVal: string, newVal: string) => {
    if (oldVal === newVal) return;
    changes.push({
      field,
      label: clampString(label, 80),
      oldValue: clampString(oldVal || '-', 240),
      newValue: clampString(newVal || '-', 240),
    });
  };

  if (after.status !== undefined) {
    const oldS = before?.status ? STATUS_LABELS[before.status] || before.status : '-';
    const newS = STATUS_LABELS[after.status] || after.status;
    push('status', 'Durum', oldS, newS);
  }
  if (after.trackingCode !== undefined && (!before || before.trackingCode !== after.trackingCode)) {
    push('trackingCode', 'Takip Kodu', fmtVal(before?.trackingCode), fmtVal(after.trackingCode));
  }
  if (after.ikn !== undefined && (!before || (before.ikn || '') !== (after.ikn || ''))) {
    push('ikn', 'İKN', fmtVal(before?.ikn), fmtVal(after.ikn));
  }
  if (after.title !== undefined && (!before || before.title !== after.title)) {
    push('title', 'İhale Adı', fmtVal(before?.title), fmtVal(after.title));
  }
  if (after.authority !== undefined && (!before || before.authority !== after.authority)) {
    push('authority', 'Kurum', fmtVal(before?.authority), fmtVal(after.authority));
  }
  if (after.tenderDate !== undefined && (!before || before.tenderDate !== after.tenderDate)) {
    push('tenderDate', 'İhale Tarihi', fmtVal(before?.tenderDate), fmtVal(after.tenderDate));
  }
  if (after.tenderTime !== undefined && (!before || before.tenderTime !== after.tenderTime)) {
    push('tenderTime', 'İhale Saati', fmtVal(before?.tenderTime), fmtVal(after.tenderTime));
  }
  if (after.location !== undefined && (!before || (before.location || '') !== (after.location || ''))) {
    push('location', 'İl / Yer', fmtVal(before?.location), fmtVal(after.location));
  }
  if (after.procurementType !== undefined && (!before || before.procurementType !== after.procurementType)) {
    const oldP = before?.procurementType ? PROCUREMENT_LABELS[before.procurementType] : '-';
    const newP = PROCUREMENT_LABELS[after.procurementType] || after.procurementType;
    push('procurementType', 'İhale Usulü', oldP, newP);
  }
  if (after.estimatedAmount !== undefined && (!before || Number(before.estimatedAmount || 0) !== Number(after.estimatedAmount || 0))) {
    push(
      'estimatedAmount',
      'Yaklaşık Maliyet',
      before ? String(before.estimatedAmount ?? 0) : '-',
      String(after.estimatedAmount ?? 0)
    );
  }
  if (after.bidBondAmount !== undefined && (!before || Number(before.bidBondAmount || 0) !== Number(after.bidBondAmount || 0))) {
    push(
      'bidBondAmount',
      'Geçici Teminat',
      before ? String(before.bidBondAmount ?? 0) : '-',
      String(after.bidBondAmount ?? 0)
    );
  }
  if (after.currency !== undefined && (!before || before.currency !== after.currency)) {
    push('currency', 'Para Birimi', fmtVal(before?.currency), fmtVal(after.currency));
  }
  if (after.winnerCompany !== undefined && (!before || (before.winnerCompany || '') !== (after.winnerCompany || ''))) {
    push('winnerCompany', 'Kazanan Firma', fmtVal(before?.winnerCompany), fmtVal(after.winnerCompany));
  }
  if (after.winningPrice !== undefined && (!before || Number(before.winningPrice || 0) !== Number(after.winningPrice || 0))) {
    push(
      'winningPrice',
      'Kazanan Fiyat',
      before && before.winningPrice ? String(before.winningPrice) : '-',
      after.winningPrice ? String(after.winningPrice) : '-'
    );
  }
  if (after.lossReason !== undefined && (!before || (before.lossReason || '') !== (after.lossReason || ''))) {
    const oldR = before?.lossReason
      ? TENDER_LOSS_REASON_LABELS[before.lossReason as TenderLossReason] || before.lossReason
      : '-';
    const newR = after.lossReason
      ? TENDER_LOSS_REASON_LABELS[after.lossReason as TenderLossReason] || after.lossReason
      : '-';
    push('lossReason', 'Kaybetme Nedeni', oldR, newR);
  }
  if (after.lossDetail !== undefined && (!before || (before.lossDetail || '') !== (after.lossDetail || ''))) {
    push('lossDetail', 'Kayıp Notu', fmtVal(before?.lossDetail), fmtVal(after.lossDetail));
  }
  if (after.resultDate !== undefined && (!before || (before.resultDate || '') !== (after.resultDate || ''))) {
    push('resultDate', 'Sonuç Tarihi', fmtVal(before?.resultDate), fmtVal(after.resultDate));
  }
  if (after.notes !== undefined && (!before || (before.notes || '') !== (after.notes || ''))) {
    push('notes', 'Notlar', fmtVal(before?.notes), fmtVal(after.notes));
  }
  if (after.checklist !== undefined && before?.checklist) {
    (Object.keys(CHECKLIST_FIELD_LABELS) as (keyof TenderChecklist)[]).forEach((k) => {
      if (Boolean(before.checklist?.[k]) !== Boolean(after.checklist?.[k])) {
        push(
          `checklist.${k}`,
          CHECKLIST_FIELD_LABELS[k],
          before.checklist?.[k] ? 'Tamam' : 'Bekliyor',
          after.checklist?.[k] ? 'Tamam' : 'Bekliyor'
        );
      }
    });
  }

  return changes.slice(0, 25);
}

async function safeRecordAuditLog(params: {
  ownerId: string;
  tenderId: string;
  entityType: AuditLogEntityType;
  entityId: string;
  entityTitle: string;
  action: AuditLogAction;
  summary: string;
  changes?: AuditLogChange[];
  actor?: ActorIdentity;
  memberIds?: string[];
}): Promise<void> {
  try {
    if (!params.ownerId) return;
    const resolvedActor = resolveActor(params.actor);
    if (!resolvedActor.uid) return;
    const logId = makeSafeId('aud');
    const cleanChanges = (params.changes || []).slice(0, 25).map((c) => ({
      field: clampString(c.field, 60) || 'field',
      label: clampString(c.label, 80) || 'Alan',
      oldValue: clampString(c.oldValue || '-', 240),
      newValue: clampString(c.newValue || '-', 240),
    }));

    await setDoc(doc(db, 'auditLogs', logId), {
      ownerId: params.ownerId,
      tenderId: params.tenderId || '',
      entityType: params.entityType,
      entityId: params.entityId,
      entityTitle: clampString(params.entityTitle, 200),
      action: params.action,
      summary: clampString(params.summary, SCHEMA_LIMITS.AUDIT_SUMMARY_MAX) || 'İşlem yapıldı.',
      changes: cleanChanges,
      actorUid: resolvedActor.uid,
      actorEmail: clampString(resolvedActor.email, SCHEMA_LIMITS.EMAIL_MAX),
      actorName: clampString(resolvedActor.displayName, 100) || 'Kullanıcı',
      memberIds: buildMemberIds(params.ownerId, params.memberIds),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn(
      '[AuditLog] Kayıt yazılamadı:',
      err instanceof Error ? err.message : String(err)
    );
  }
}

export function subscribeTenderAuditLogs(
  currentUid: string,
  workspaceOwnerId: string,
  tenderId: string,
  onData: (logs: AuditLogEntry[]) => void
) {
  const path = `auditLogs?tenderId=${tenderId}`;
  const q = query(
    collection(db, 'auditLogs'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    where('tenderId', '==', tenderId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AuditLogEntry[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<AuditLogEntry, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds || 0;
        const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds || 0;
        return bSec - aSec;
      });
      onData(items);
    },
    (error) => {
      console.warn(
        '[AuditLog] İhale işlem kaydı okunamadı:',
        path,
        error instanceof Error ? error.message : String(error)
      );
      onData([]);
    }
  );
}

export function subscribeWorkspaceAuditLogs(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (logs: AuditLogEntry[]) => void
) {
  const path = 'auditLogs';
  const q = query(
    collection(db, 'auditLogs'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AuditLogEntry[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<AuditLogEntry, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds || 0;
        const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds || 0;
        return bSec - aSec;
      });
      onData(items);
    },
    (error) => {
      console.warn(
        '[AuditLog] İşlem kayıtları okunamadı:',
        path,
        error instanceof Error ? error.message : String(error)
      );
      onData([]);
    }
  );
}

export async function upsertWorkspaceMemberSummary(
  member: {
    uid: string;
    ownerId: string;
    displayName: string;
    department: string;
    role: UserRole;
    status: UserAuthStatus;
  },
  memberIds?: string[]
): Promise<void> {
  if (!member.uid || !member.ownerId) return;
  const path = `workspaceMembers/${member.uid}`;
  try {
    await setDoc(doc(db, 'workspaceMembers', member.uid), {
      uid: member.uid,
      ownerId: member.ownerId,
      displayName: clampString(member.displayName, 100) || 'Kullanıcı',
      department: clampString(member.department, SCHEMA_LIMITS.DEPARTMENT_MAX),
      role: member.role,
      status: member.status,
      memberIds: buildMemberIds(member.ownerId, memberIds, member.uid),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

async function safeSyncWorkspaceMemberCard(authDoc: UserAuthorization): Promise<void> {
  if (!authDoc.uid || !authDoc.workspaceOwnerId) return;
  try {
    const memberRef = doc(db, 'workspaceMembers', authDoc.uid);
    const existingSnap = await getDoc(memberRef);
    const nextName = clampString(authDoc.displayName || 'Kullanıcı', 100) || 'Kullanıcı';
    const nextDept = clampString(authDoc.department || '', SCHEMA_LIMITS.DEPARTMENT_MAX);

    if (existingSnap.exists()) {
      // Only workspace admins can update existing workspaceMembers docs per Firestore rules
      if (authDoc.role !== 'admin') return;
      const existing = existingSnap.data() as WorkspaceMemberSummary;
      if (
        existing.ownerId === authDoc.workspaceOwnerId &&
        (existing.displayName || '') === nextName &&
        (existing.department || '') === nextDept &&
        existing.role === authDoc.role &&
        existing.status === authDoc.status
      ) {
        return;
      }
    }

    await upsertWorkspaceMemberSummary(
      {
        uid: authDoc.uid,
        ownerId: authDoc.workspaceOwnerId,
        displayName: nextName,
        department: nextDept,
        role: authDoc.role,
        status: authDoc.status,
      },
      authDoc.managerUids
    );
  } catch (err) {
    console.warn(
      '[WorkspaceMembers] Ekip dizini güncellenemedi:',
      err instanceof Error ? err.message : String(err)
    );
  }
}

export async function syncAllWorkspaceMembersDirectory(
  workspaceOwnerId: string,
  usersList: UserAuthorization[],
  activeMemberUids: string[],
  existingDirectory?: WorkspaceMemberSummary[]
): Promise<number> {
  const members = buildMemberIds(workspaceOwnerId, activeMemberUids);
  const existingMap = new Map<string, WorkspaceMemberSummary>();
  if (existingDirectory) {
    for (const item of existingDirectory) {
      if (item && item.uid) existingMap.set(item.uid, item);
    }
  }

  let synced = 0;
  for (const u of usersList) {
    const owner = u.workspaceOwnerId || (u.uid === workspaceOwnerId ? workspaceOwnerId : '');
    if (owner !== workspaceOwnerId) continue;

    const nextName = clampString(u.displayName || 'Kullanıcı', 100) || 'Kullanıcı';
    const nextDept = clampString(u.department || '', SCHEMA_LIMITS.DEPARTMENT_MAX);
    const targetMembers = buildMemberIds(workspaceOwnerId, members, u.uid);
    const existing = existingMap.get(u.uid);

    if (
      existing &&
      existing.ownerId === workspaceOwnerId &&
      (existing.displayName || '') === nextName &&
      (existing.department || '') === nextDept &&
      existing.role === u.role &&
      existing.status === u.status &&
      sameStringArray(existing.memberIds, targetMembers)
    ) {
      continue;
    }

    try {
      await upsertWorkspaceMemberSummary(
        {
          uid: u.uid,
          ownerId: workspaceOwnerId,
          displayName: nextName,
          department: nextDept,
          role: u.role,
          status: u.status,
        },
        members
      );
      synced += 1;
    } catch (err) {
      if (isQuotaExceededError(err)) {
        throw err;
      }
      // Skip individual non-quota sync error
    }
  }
  return synced;
}

export function subscribeWorkspaceMembers(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (members: WorkspaceMemberSummary[]) => void
) {
  const path = 'workspaceMembers';
  const q = query(
    collection(db, 'workspaceMembers'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: WorkspaceMemberSummary[] = snap.docs.map((d) => ({
        ...(d.data() as WorkspaceMemberSummary),
      }));
      const roleRank: Record<UserRole, number> = {
        admin: 0,
        onay_yetkilisi: 1,
        ihale_sorumlusu: 2,
        goruntuleyici: 3,
      };
      items.sort((a, b) => {
        if (a.status !== b.status) {
          if (a.status === 'active') return -1;
          if (b.status === 'active') return 1;
        }
        const rankDiff = (roleRank[a.role] ?? 9) - (roleRank[b.role] ?? 9);
        if (rankDiff !== 0) return rankDiff;
        return (a.displayName || '').localeCompare(b.displayName || '', 'tr');
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

// =========================================================================
// 10. Silme Onay Talepleri (Delete Requests — Yönetici Onaylı Silme Akışı)
// =========================================================================

export function subscribeDeleteRequests(
  currentUid: string,
  workspaceOwnerId: string,
  onData: (requests: DeleteRequest[]) => void
) {
  const path = 'deleteRequests';
  const q = query(
    collection(db, 'deleteRequests'),
    ownerOrMemberFilter(currentUid, workspaceOwnerId),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: DeleteRequest[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<DeleteRequest, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        if (a.status !== b.status) {
          if (a.status === 'pending') return -1;
          if (b.status === 'pending') return 1;
        }
        const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds || 0;
        const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds || 0;
        return bSec - aSec;
      });
      onData(items);
    },
    (error) => {
      console.warn(
        '[DeleteRequests] Silme onay talepleri okunamadı:',
        path,
        error instanceof Error ? error.message : String(error)
      );
      onData([]);
    }
  );
}

export async function createDeleteRequest(params: {
  workspaceOwnerId: string;
  entityType: DeleteRequestEntityType;
  entityId: string;
  parentTenderId?: string;
  parentTenderCode?: string;
  entityTitle: string;
  entitySubtitle?: string;
  reason?: string;
  actor?: ActorIdentity;
  memberIds?: string[];
}): Promise<string> {
  const requestId = makeSafeId('dr');
  const path = `deleteRequests/${requestId}`;
  const resolvedActor = resolveActor(params.actor);
  const members = buildMemberIds(params.workspaceOwnerId, params.memberIds);
  const cleanTitle = clampString(params.entityTitle, 200) || 'Kayıt';
  const cleanReason = clampString(
    params.reason || '',
    SCHEMA_LIMITS.DELETE_REQUEST_REASON_MAX
  );

  try {
    await setDoc(doc(db, 'deleteRequests', requestId), {
      ownerId: params.workspaceOwnerId,
      entityType: params.entityType,
      entityId: params.entityId,
      parentTenderId: clampString(params.parentTenderId || '', 128),
      parentTenderCode: clampString(params.parentTenderCode || '', 64),
      entityTitle: cleanTitle,
      entitySubtitle: clampString(params.entitySubtitle || '', 200),
      reason: cleanReason,
      status: 'pending',
      requestedBy: resolvedActor.uid,
      requestedByEmail: clampString(resolvedActor.email, SCHEMA_LIMITS.EMAIL_MAX),
      requestedByName: clampString(resolvedActor.displayName, 100) || 'Kullanıcı',
      reviewedBy: '',
      reviewedByName: '',
      reviewNote: '',
      reviewedAt: null,
      memberIds: members,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const entityLabel =
      DELETE_REQUEST_ENTITY_LABELS[params.entityType] || 'Kayıt';
    await safeRecordAuditLog({
      ownerId: params.workspaceOwnerId,
      tenderId:
        params.entityType === 'tender'
          ? params.entityId
          : params.parentTenderId || '',
      entityType: params.entityType,
      entityId: params.entityId,
      entityTitle: cleanTitle,
      action: 'delete_request_create',
      summary: `${resolvedActor.displayName} tarafından "${clampString(
        cleanTitle,
        100
      )}" (${entityLabel}) için yönetici silme onayı talep edildi.${
        cleanReason ? ` Neden: ${clampString(cleanReason, 100)}` : ''
      }`,
      changes: cleanReason
        ? [
            {
              field: 'reason',
              label: 'Talep Nedeni',
              oldValue: '-',
              newValue: clampString(cleanReason, 240),
            },
          ]
        : [],
      actor: resolvedActor,
      memberIds: members,
    });

    return requestId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function approveDeleteRequest(params: {
  currentUid: string;
  workspaceOwnerId: string;
  request: DeleteRequest;
  targetTender?: Tender | null;
  targetTenderDoc?: TenderDocument | null;
  targetVaultDoc?: CompanyVaultDocument | null;
  actor?: ActorIdentity;
  canManageProducts?: boolean;
  reviewNote?: string;
  memberIds?: string[];
}): Promise<void> {
  const { currentUid, workspaceOwnerId, request } = params;
  const resolvedActor = resolveActor(params.actor);
  const members = buildMemberIds(workspaceOwnerId, params.memberIds || request.memberIds);

  if (request.entityType === 'tender') {
    let target = params.targetTender || null;
    if (!target) {
      const snap = await getDoc(doc(db, 'tenders', request.entityId));
      if (snap.exists()) {
        target = { ...(snap.data() as Omit<Tender, 'id'>), id: snap.id };
      }
    }
    if (target) {
      await deleteTender(currentUid, workspaceOwnerId, target, {
        canManageProducts: params.canManageProducts,
        actor: resolvedActor,
        memberIds: members,
        isAdmin: true,
      });
    }
  } else if (request.entityType === 'tender_document') {
    const parentTenderId = request.parentTenderId;
    if (parentTenderId) {
      let targetDoc = params.targetTenderDoc || null;
      if (!targetDoc) {
        const snap = await getDoc(
          doc(db, 'tenders', parentTenderId, 'documents', request.entityId)
        );
        if (snap.exists()) {
          targetDoc = { ...(snap.data() as Omit<TenderDocument, 'id'>), id: snap.id };
        }
      }
      if (targetDoc) {
        await deleteTenderDocument(currentUid, workspaceOwnerId, parentTenderId, targetDoc, {
          actor: resolvedActor,
          parentTenderCode: request.parentTenderCode,
          memberIds: members,
          isAdmin: true,
        });
      }
    }
  } else if (request.entityType === 'company_vault') {
    let targetVault = params.targetVaultDoc || null;
    if (!targetVault) {
      const snap = await getDoc(doc(db, 'companyVault', request.entityId));
      if (snap.exists()) {
        targetVault = {
          ...(snap.data() as Omit<CompanyVaultDocument, 'id'>),
          id: snap.id,
        };
      }
    }
    if (targetVault) {
      await deleteCompanyVaultDocument(currentUid, workspaceOwnerId, targetVault, {
        actor: resolvedActor,
        memberIds: members,
        isAdmin: true,
      });
    }
  }

  const path = `deleteRequests/${request.id}`;
  const cleanNote = clampString(
    params.reviewNote || '',
    SCHEMA_LIMITS.DELETE_REQUEST_REASON_MAX
  );
  try {
    await updateDoc(doc(db, 'deleteRequests', request.id), {
      status: 'approved',
      reviewedBy: resolvedActor.uid,
      reviewedByName: clampString(resolvedActor.displayName, 100) || 'Yönetici',
      reviewNote: cleanNote,
      reviewedAt: serverTimestamp(),
      memberIds: members,
      updatedAt: serverTimestamp(),
    });

    await safeRecordAuditLog({
      ownerId: workspaceOwnerId,
      tenderId:
        request.entityType === 'tender'
          ? request.entityId
          : request.parentTenderId || '',
      entityType: request.entityType,
      entityId: request.entityId,
      entityTitle: request.entityTitle,
      action: 'delete_request_approve',
      summary: `${resolvedActor.displayName} yönetici onayı ile ${request.requestedByName} kullanıcısının "${clampString(
        request.entityTitle,
        90
      )}" silme talebini onayladı.`,
      changes: [
        {
          field: 'deleteRequestStatus',
          label: 'Silme Talebi',
          oldValue: 'Yönetici Onayı Bekliyor',
          newValue: 'Onaylandı ve Geri Dönüşüm Kutusuna Taşındı',
        },
      ],
      actor: resolvedActor,
      memberIds: members,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function rejectDeleteRequest(params: {
  workspaceOwnerId: string;
  request: DeleteRequest;
  actor?: ActorIdentity;
  reviewNote?: string;
  memberIds?: string[];
}): Promise<void> {
  const { workspaceOwnerId, request } = params;
  const resolvedActor = resolveActor(params.actor);
  const members = buildMemberIds(workspaceOwnerId, params.memberIds || request.memberIds);
  const path = `deleteRequests/${request.id}`;
  const cleanNote = clampString(
    params.reviewNote || '',
    SCHEMA_LIMITS.DELETE_REQUEST_REASON_MAX
  );

  try {
    await updateDoc(doc(db, 'deleteRequests', request.id), {
      status: 'rejected',
      reviewedBy: resolvedActor.uid,
      reviewedByName: clampString(resolvedActor.displayName, 100) || 'Yönetici',
      reviewNote: cleanNote,
      reviewedAt: serverTimestamp(),
      memberIds: members,
      updatedAt: serverTimestamp(),
    });

    await safeRecordAuditLog({
      ownerId: workspaceOwnerId,
      tenderId:
        request.entityType === 'tender'
          ? request.entityId
          : request.parentTenderId || '',
      entityType: request.entityType,
      entityId: request.entityId,
      entityTitle: request.entityTitle,
      action: 'delete_request_reject',
      summary: `${resolvedActor.displayName}, ${request.requestedByName} kullanıcısının "${clampString(
        request.entityTitle,
        90
      )}" silme talebini reddetti.`,
      changes: [
        {
          field: 'deleteRequestStatus',
          label: 'Silme Talebi',
          oldValue: 'Yönetici Onayı Bekliyor',
          newValue: cleanNote ? `Reddedildi (${clampString(cleanNote, 120)})` : 'Reddedildi',
        },
      ],
      actor: resolvedActor,
      memberIds: members,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// =========================================================================
// 11. Yönetici Toplu İhale Silme & Veritabanı Sıfırlama (Admin Bulk Purge)
// =========================================================================

export interface BulkPurgeResult {
  deletedTenders: number;
  deletedSubdocs: number;
  deletedPricingSheets: number;
  deletedTrash: number;
  deletedDeleteRequests: number;
  deletedOtherDocs: number;
}

export async function purgeAllTenders(params: {
  currentUid: string;
  workspaceOwnerId: string;
  knownTenders: Tender[];
  isAdmin: boolean;
  includeTrashTenders?: boolean;
  onProgress?: (msg: string) => void;
}): Promise<BulkPurgeResult> {
  if (!params.isAdmin) {
    throw new Error('Bu işlem yalnızca sistem yöneticisi tarafından yapılabilir.');
  }

  const result: BulkPurgeResult = {
    deletedTenders: 0,
    deletedSubdocs: 0,
    deletedPricingSheets: 0,
    deletedTrash: 0,
    deletedDeleteRequests: 0,
    deletedOtherDocs: 0,
  };

  try {
    params.onProgress?.('Kayıtlı ihaleler taranıyor…');
    const tenderMap = new Map<string, Pick<Tender, 'id' | 'ownerId'>>();
    for (const t of params.knownTenders) {
      tenderMap.set(t.id, { id: t.id, ownerId: t.ownerId || params.workspaceOwnerId });
    }

    const wsSnap = await getDocs(
      query(collection(db, 'tenders'), where('ownerId', '==', params.workspaceOwnerId))
    );
    wsSnap.docs.forEach((d) => {
      const data = d.data() as Partial<Tender>;
      tenderMap.set(d.id, { id: d.id, ownerId: data.ownerId || params.workspaceOwnerId });
    });

    // Bootstrap / multi-owner recovery: attempt full collection list if allowed by rules
    try {
      const allSnap = await getDocs(collection(db, 'tenders'));
      allSnap.docs.forEach((d) => {
        const data = d.data() as Partial<Tender>;
        if (!tenderMap.has(d.id)) {
          tenderMap.set(d.id, { id: d.id, ownerId: data.ownerId || params.workspaceOwnerId });
        }
      });
    } catch {
      // Non-bootstrap admins only see their workspace ownerId tenders
    }

    const targets = Array.from(tenderMap.values());
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      params.onProgress?.(`İhaleler kalıcı siliniyor (${i + 1}/${targets.length})…`);
      const subRes = await permanentlyPurgeSingleTender(
        params.currentUid,
        params.workspaceOwnerId,
        target,
        { isAdmin: true, canManageProducts: true }
      );
      result.deletedTenders += 1;
      result.deletedSubdocs += subRes.deletedSubdocs;
      result.deletedPricingSheets += subRes.deletedPricingSheets;
    }

    // Delete any remaining tenderPricingSheets in workspace
    params.onProgress?.('İhale fiyat çalışmaları temizleniyor…');
    const pricingSnap = await getDocs(
      query(collection(db, 'tenderPricingSheets'), where('ownerId', '==', params.workspaceOwnerId))
    );
    if (!pricingSnap.empty) {
      result.deletedPricingSheets += await deleteRefsInBatches(
        pricingSnap.docs.map((d) => d.ref)
      );
    }

    // Unlink any bidProducts still pointing to a tenderId
    const linkedProductsSnap = await getDocs(
      query(collection(db, 'bidProducts'), where('ownerId', '==', params.workspaceOwnerId))
    );
    const linkedToClear = linkedProductsSnap.docs.filter((d) => {
      const tid = (d.data() as { tenderId?: string }).tenderId;
      return Boolean(tid);
    });
    if (linkedToClear.length > 0) {
      await commitInChunks(
        linkedToClear.map((p) => ({
          ref: p.ref,
          data: {
            tenderId: '',
            tenderTrackingCode: '',
            updatedAt: serverTimestamp(),
          },
        }))
      );
    }

    if (params.includeTrashTenders !== false) {
      params.onProgress?.('Çöp kutusu ve silme talepleri temizleniyor…');
      const trashSnap = await getDocs(
        query(collection(db, 'recycleBin'), where('ownerId', '==', params.workspaceOwnerId))
      );
      const tenderTrashDocs = trashSnap.docs.filter((d) => {
        const et = (d.data() as { entityType?: string }).entityType;
        return et === 'tender' || et === 'tender_document';
      });
      const trashChunkRefs: DocumentReference[] = [];
      for (const td of tenderTrashDocs) {
        try {
          const cs = await getDocs(collection(db, 'recycleBin', td.id, 'chunks'));
          cs.docs.forEach((c) => trashChunkRefs.push(c.ref));
        } catch (err) {
          if (isQuotaExceededError(err)) throw err;
        }
      }
      result.deletedSubdocs += await deleteRefsInBatches(trashChunkRefs);
      result.deletedTrash += await deleteRefsInBatches(tenderTrashDocs.map((d) => d.ref));

      const reqSnap = await getDocs(
        query(collection(db, 'deleteRequests'), where('ownerId', '==', params.workspaceOwnerId))
      );
      const tenderReqDocs = reqSnap.docs.filter((d) => {
        const et = (d.data() as { entityType?: string }).entityType;
        return et === 'tender' || et === 'tender_document';
      });
      result.deletedDeleteRequests += await deleteRefsInBatches(
        tenderReqDocs.map((d) => d.ref)
      );
    }

    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'tenders');
  }
}

export async function purgeEntireWorkspaceDatabase(params: {
  currentUid: string;
  workspaceOwnerId: string;
  knownTenders: Tender[];
  isAdmin: boolean;
  onProgress?: (msg: string) => void;
}): Promise<BulkPurgeResult> {
  if (!params.isAdmin) {
    throw new Error('Bu işlem yalnızca sistem yöneticisi tarafından yapılabilir.');
  }

  try {
    const result = await purgeAllTenders({
      ...params,
      includeTrashTenders: true,
    });

    const collectionsWithChunks = ['companyVault', 'recycleBin'] as const;
    for (const colName of collectionsWithChunks) {
      params.onProgress?.(`${colName} kayıtları ve dosya parçaları siliniyor…`);
      const snap = await getDocs(
        query(collection(db, colName), where('ownerId', '==', params.workspaceOwnerId))
      );
      const chunkRefs: DocumentReference[] = [];
      for (const docItem of snap.docs) {
        try {
          const cSnap = await getDocs(collection(db, colName, docItem.id, 'chunks'));
          cSnap.docs.forEach((c) => chunkRefs.push(c.ref));
        } catch (err) {
          if (isQuotaExceededError(err)) throw err;
        }
      }
      result.deletedSubdocs += await deleteRefsInBatches(chunkRefs);
      const deletedCount = await deleteRefsInBatches(snap.docs.map((d) => d.ref));
      if (colName === 'recycleBin') {
        result.deletedTrash += deletedCount;
      } else {
        result.deletedOtherDocs += deletedCount;
      }
    }

    const simpleCollections = [
      'bidProducts',
      'accountingCompanies',
      'accountingEntries',
      'accountingCheques',
      'accountingAccounts',
      'accountingTransfers',
      'accountingRecurring',
      'accountingGoals',
      'projects',
      'projectTransactions',
      'salesQuotes',
      'tenderPricingSheets',
      'deleteRequests',
      'auditLogs',
    ] as const;

    for (const colName of simpleCollections) {
      params.onProgress?.(`${colName} kayıtları temizleniyor…`);
      const snap = await getDocs(
        query(collection(db, colName), where('ownerId', '==', params.workspaceOwnerId))
      );
      if (!snap.empty) {
        const count = await deleteRefsInBatches(snap.docs.map((d) => d.ref));
        if (colName === 'deleteRequests') {
          result.deletedDeleteRequests += count;
        } else {
          result.deletedOtherDocs += count;
        }
      }
    }

    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'workspace');
  }
}
