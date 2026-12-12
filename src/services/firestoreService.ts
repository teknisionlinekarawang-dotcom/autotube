import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from './firestoreError';
import type { PersistedWorkspace } from './storageService';
import type {
  CalendarItem,
  CloudProjectSummary,
  GeneratedAsset,
  ProductionStatus,
  VideoPackage,
} from '../types';
import { DEFAULT_SETTINGS } from '../utils/demoData';
import {
  clampString,
  normalizeCalendarDateString,
  sanitizeAssetForFirestore,
  sanitizeFirestoreId,
  sanitizePackageForFirestore,
  stripUndefinedDeep,
} from '../utils/firestoreSanitizers';

export { sanitizeAssetForFirestore, sanitizeFirestoreId, sanitizePackageForFirestore };

export const DEFAULT_PROJECT_ID = 'workspace-utama';
export const DEFAULT_PROJECT_NAME = 'Workspace Utama';

const VALID_STATUSES: ProductionStatus[] = [
  'Ide',
  'Naskah',
  'Storyboard',
  'Produksi',
  'Review',
  'Terjadwal',
  'Terbit',
];


function timestampToIso(ts: any): string {
  if (!ts) return new Date().toISOString();
  if (typeof ts?.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof ts === 'string') return ts;
  return new Date().toISOString();
}

export const firestoreService = {
  async ensureUserProfile(
    user: User,
    preferredProjectId = DEFAULT_PROJECT_ID,
    claimDetectedPlan?: 'standard' | 'plus' | 'pro' | null
  ): Promise<string> {
    const uid = sanitizeFirestoreId(user.uid, 'user');
    const path = `users/${uid}`;
    const userRef = doc(db, 'users', uid);

    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        const activeProjectId = sanitizeFirestoreId(preferredProjectId, 'proj');
        const accountPlan = claimDetectedPlan || 'standard';
        const planSource = claimDetectedPlan ? 'claims' : 'default';
        await setDoc(userRef, {
          uid,
          email: clampString(user.email, `${uid}@users.autotube.local`, 320),
          displayName: String(user.displayName || 'Kreator YouTube').slice(0, 120),
          photoURL: String(user.photoURL || '').slice(0, 512),
          activeProjectId,
          accountPlan,
          planSource,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return activeProjectId;
      }

      const data = snap.data();
      const existingActive = sanitizeFirestoreId(data?.activeProjectId || preferredProjectId, 'proj');
      const existingPlan =
        data?.accountPlan === 'pro' || data?.accountPlan === 'plus' || data?.accountPlan === 'standard'
          ? data.accountPlan
          : 'standard';
      const existingSource =
        data?.planSource === 'claims' || data?.planSource === 'manual' || data?.planSource === 'default'
          ? data.planSource
          : 'default';
      const nextPlan = claimDetectedPlan || existingPlan;
      const nextSource = claimDetectedPlan ? 'claims' : existingSource;

      await updateDoc(userRef, {
        displayName: String(user.displayName || data?.displayName || 'Kreator YouTube').slice(0, 120),
        photoURL: String(user.photoURL || data?.photoURL || '').slice(0, 512),
        activeProjectId: existingActive,
        accountPlan: nextPlan,
        planSource: nextSource,
        updatedAt: serverTimestamp(),
      });
      return existingActive;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async getUserAccountPlan(uidRaw: string): Promise<{
    accountPlan: 'standard' | 'plus' | 'pro';
    planSource: 'claims' | 'manual' | 'default';
  }> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const path = `users/${uid}`;
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      const data = snap.data();
      const accountPlan =
        data?.accountPlan === 'pro' || data?.accountPlan === 'plus' || data?.accountPlan === 'standard'
          ? data.accountPlan
          : 'standard';
      const planSource =
        data?.planSource === 'claims' || data?.planSource === 'manual' || data?.planSource === 'default'
          ? data.planSource
          : 'default';
      return { accountPlan, planSource };
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }
  },

  async updateUserAccountPlan(
    uidRaw: string,
    accountPlan: 'standard' | 'plus' | 'pro',
    planSource: 'claims' | 'manual' | 'default' = 'manual'
  ): Promise<void> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const path = `users/${uid}`;
    try {
      await updateDoc(doc(db, 'users', uid), {
        accountPlan,
        planSource,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async setActiveProjectForUser(uidRaw: string, projectIdRaw: string): Promise<void> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const projectId = sanitizeFirestoreId(projectIdRaw, 'proj');
    const path = `users/${uid}`;
    try {
      await updateDoc(doc(db, 'users', uid), {
        activeProjectId: projectId,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async listUserProjects(uidRaw: string): Promise<CloudProjectSummary[]> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const path = `users/${uid}/projects`;
    try {
      const q = query(collection(db, 'users', uid, 'projects'), where('ownerId', '==', uid));
      const snap = await getDocs(q);
      const list: CloudProjectSummary[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data?.name || DEFAULT_PROJECT_NAME),
          channelCount: Array.isArray(data?.channels) ? data.channels.length : 0,
          updatedAt: timestampToIso(data?.updatedAt),
        };
      });
      return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  },

  subscribeUserProjects(
    uidRaw: string,
    onUpdate: (projects: CloudProjectSummary[]) => void
  ): Unsubscribe {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const path = `users/${uid}/projects`;
    const q = query(collection(db, 'users', uid, 'projects'), where('ownerId', '==', uid));
    return onSnapshot(
      q,
      (snap) => {
        const list: CloudProjectSummary[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            name: String(data?.name || DEFAULT_PROJECT_NAME),
            channelCount: Array.isArray(data?.channels) ? data.channels.length : 0,
            updatedAt: timestampToIso(data?.updatedAt),
          };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        onUpdate(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );
  },

  async loadProjectWorkspace(
    uidRaw: string,
    projectIdRaw: string
  ): Promise<{
    exists: boolean;
    projectName: string;
    workspace: PersistedWorkspace;
  }> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const projectId = sanitizeFirestoreId(projectIdRaw, 'proj');
    const projectPath = `users/${uid}/projects/${projectId}`;

    try {
      const projSnap = await getDoc(doc(db, 'users', uid, 'projects', projectId));
      if (!projSnap.exists()) {
        return {
          exists: false,
          projectName: DEFAULT_PROJECT_NAME,
          workspace: {
            channels: [],
            calendarItems: [],
            packages: [],
            performance: [],
            templates: [],
            settings: { ...DEFAULT_SETTINGS },
            activeChannelId: '',
            onboarded: false,
          },
        };
      }

      const projData = projSnap.data();

      const calQ = query(
        collection(db, 'users', uid, 'projects', projectId, 'calendarItems'),
        where('ownerId', '==', uid),
        where('projectId', '==', projectId)
      );
      const pkgQ = query(
        collection(db, 'users', uid, 'projects', projectId, 'packages'),
        where('ownerId', '==', uid),
        where('projectId', '==', projectId)
      );

      const [calSnap, pkgSnap] = await Promise.all([getDocs(calQ), getDocs(pkgQ)]);

      const calendarItems: CalendarItem[] = calSnap.docs.map((d) => {
        const docData = d.data();
        const payload = (docData?.payload || {}) as Partial<CalendarItem>;
        return {
          ...payload,
          id: String(payload.id || d.id),
          channelId: String(docData.channelId || payload.channelId || ''),
          date: String(docData.date || payload.date || ''),
          theme: String(docData.theme || payload.theme || ''),
          workingTitle: String(docData.workingTitle || payload.workingTitle || ''),
          pillar: String(docData.pillar || payload.pillar || ''),
          status: (docData.status || payload.status || 'Ide') as ProductionStatus,
          potentialReason: String(payload.potentialReason || ''),
          potentialScore: Number(payload.potentialScore ?? 80),
          competition: (payload.competition || 'sedang') as CalendarItem['competition'],
        };
      });

      const packages: VideoPackage[] = pkgSnap.docs.map((d) => {
        const docData = d.data();
        return docData.payload as VideoPackage;
      });

      const channels = Array.isArray(projData?.channels) ? projData.channels : [];
      return {
        exists: true,
        projectName: String(projData?.name || DEFAULT_PROJECT_NAME),
        workspace: {
          channels,
          calendarItems,
          packages,
          performance: Array.isArray(projData?.performance) ? projData.performance : [],
          templates: Array.isArray(projData?.templates) ? projData.templates : [],
          settings: { ...DEFAULT_SETTINGS, ...(projData?.settings || {}) },
          activeChannelId: String(projData?.activeChannelId || channels[0]?.id || ''),
          onboarded: Boolean(projData?.onboarded ?? channels.length > 0),
        },
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, projectPath);
    }
  },

  async saveProjectWorkspace(
    uidRaw: string,
    projectIdRaw: string,
    projectName: string,
    workspace: PersistedWorkspace
  ): Promise<void> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const projectId = sanitizeFirestoreId(projectIdRaw, 'proj');
    const projectPath = `users/${uid}/projects/${projectId}`;
    const projectRef = doc(db, 'users', uid, 'projects', projectId);

    const isPlainRecord = (val: unknown): val is Record<string, unknown> =>
      Boolean(val) && typeof val === 'object' && !Array.isArray(val);
    const boundedChannels = stripUndefinedDeep(
      (workspace.channels || []).filter(isPlainRecord).slice(0, 25)
    );
    const boundedPerf = stripUndefinedDeep(
      (workspace.performance || []).filter(isPlainRecord).slice(0, 200)
    );
    const boundedTemplates = stripUndefinedDeep(
      (workspace.templates || []).filter(isPlainRecord).slice(0, 100)
    );
    const cleanSettings = stripUndefinedDeep({
      ...DEFAULT_SETTINGS,
      ...(workspace.settings || {}),
    });
    const cleanName = clampString(projectName, DEFAULT_PROJECT_NAME, 120);
    const activeChannelId = String(
      workspace.activeChannelId || boundedChannels[0]?.id || ''
    ).slice(0, 128);

    try {
      const snap = await getDoc(projectRef);
      if (!snap.exists()) {
        await setDoc(projectRef, {
          id: projectId,
          ownerId: uid,
          name: cleanName,
          activeChannelId,
          onboarded: Boolean(workspace.onboarded),
          channels: boundedChannels,
          performance: boundedPerf,
          templates: boundedTemplates,
          settings: cleanSettings,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(projectRef, {
          name: cleanName,
          activeChannelId,
          onboarded: Boolean(workspace.onboarded),
          channels: boundedChannels,
          performance: boundedPerf,
          templates: boundedTemplates,
          settings: cleanSettings,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, projectPath);
    }

    // Sync calendarItems subcollection
    const calColPath = `${projectPath}/calendarItems`;
    try {
      const existingCalSnap = await getDocs(
        query(
          collection(db, 'users', uid, 'projects', projectId, 'calendarItems'),
          where('ownerId', '==', uid),
          where('projectId', '==', projectId)
        )
      );
      const existingCalIds = new Set(existingCalSnap.docs.map((d) => d.id));
      const desiredCalIds = new Set<string>();

      for (const item of workspace.calendarItems || []) {
        const docId = sanitizeFirestoreId(item.id, 'cal');
        desiredCalIds.add(docId);
        const itemRef = doc(db, 'users', uid, 'projects', projectId, 'calendarItems', docId);
        const status: ProductionStatus = VALID_STATUSES.includes(item.status)
          ? item.status
          : 'Ide';
        const commonFields = {
          channelId: clampString(item.channelId, 'default_channel', 128),
          date: normalizeCalendarDateString(item.date),
          theme: clampString(item.theme, 'Tema Konten', 300),
          workingTitle: clampString(item.workingTitle, 'Ide Video', 300),
          pillar: clampString(item.pillar, 'Umum', 160),
          status,
          payload: stripUndefinedDeep({ ...item, id: docId }),
        };

        if (existingCalIds.has(docId)) {
          await updateDoc(itemRef, {
            ...commonFields,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(itemRef, {
            id: docId,
            ownerId: uid,
            projectId,
            ...commonFields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      for (const oldId of existingCalIds) {
        if (!desiredCalIds.has(oldId)) {
          await deleteDoc(doc(db, 'users', uid, 'projects', projectId, 'calendarItems', oldId));
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, calColPath);
    }

    // Sync packages subcollection
    const pkgColPath = `${projectPath}/packages`;
    try {
      const existingPkgSnap = await getDocs(
        query(
          collection(db, 'users', uid, 'projects', projectId, 'packages'),
          where('ownerId', '==', uid),
          where('projectId', '==', projectId)
        )
      );
      const existingPkgIds = new Set(existingPkgSnap.docs.map((d) => d.id));
      const desiredPkgIds = new Set<string>();

      for (const pkg of workspace.packages || []) {
        const docId = sanitizeFirestoreId(pkg.id, 'pkg');
        desiredPkgIds.add(docId);
        const pkgRef = doc(db, 'users', uid, 'projects', projectId, 'packages', docId);
        const sanitizedPkg = sanitizePackageForFirestore({ ...pkg, id: docId });
        const commonFields = {
          calendarItemId: clampString(sanitizedPkg.calendarItemId, 'cal_item', 128),
          channelId: clampString(sanitizedPkg.channelId, 'default_channel', 128),
          selectedTitle: clampString(sanitizedPkg.selectedTitle, 'Paket Video', 300),
          payload: sanitizedPkg,
        };

        if (existingPkgIds.has(docId)) {
          await updateDoc(pkgRef, {
            ...commonFields,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(pkgRef, {
            id: docId,
            ownerId: uid,
            projectId,
            ...commonFields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      for (const oldId of existingPkgIds) {
        if (!desiredPkgIds.has(oldId)) {
          await deleteDoc(doc(db, 'users', uid, 'projects', projectId, 'packages', oldId));
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, pkgColPath);
    }
  },

  async createCloudProject(
    uidRaw: string,
    projectName: string,
    initialWorkspace: PersistedWorkspace
  ): Promise<string> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const projectId = sanitizeFirestoreId(`proj_${Date.now()}`, 'proj');
    await this.saveProjectWorkspace(uid, projectId, projectName, initialWorkspace);
    await this.setActiveProjectForUser(uid, projectId);
    return projectId;
  },

  async renameCloudProject(uidRaw: string, projectIdRaw: string, newName: string): Promise<void> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const projectId = sanitizeFirestoreId(projectIdRaw, 'proj');
    const path = `users/${uid}/projects/${projectId}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'projects', projectId), {
        name: clampString(newName, DEFAULT_PROJECT_NAME, 120),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async deleteCloudProject(uidRaw: string, projectIdRaw: string): Promise<void> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const projectId = sanitizeFirestoreId(projectIdRaw, 'proj');
    const path = `users/${uid}/projects/${projectId}`;
    try {
      const calSnap = await getDocs(
        query(
          collection(db, 'users', uid, 'projects', projectId, 'calendarItems'),
          where('ownerId', '==', uid),
          where('projectId', '==', projectId)
        )
      );
      for (const d of calSnap.docs) {
        await deleteDoc(d.ref);
      }
      const pkgSnap = await getDocs(
        query(
          collection(db, 'users', uid, 'projects', projectId, 'packages'),
          where('ownerId', '==', uid),
          where('projectId', '==', projectId)
        )
      );
      for (const d of pkgSnap.docs) {
        await deleteDoc(d.ref);
      }
      await deleteDoc(doc(db, 'users', uid, 'projects', projectId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },

  async fetchUserAssets(uidRaw: string): Promise<GeneratedAsset[]> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const path = `users/${uid}/assets`;
    try {
      const q = query(collection(db, 'users', uid, 'assets'), where('ownerId', '==', uid));
      const snap = await getDocs(q);
      const list: GeneratedAsset[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          assetType: (data.assetType || 'image') as GeneratedAsset['assetType'],
          modelUsed: String(data.modelUsed || 'gemini'),
          title: String(data.title || 'Aset AI'),
          prompt: String(data.prompt || ''),
          aspectRatio: data.aspectRatio ? String(data.aspectRatio) : undefined,
          mimeType: String(data.mimeType || 'application/octet-stream'),
          dataUrl: String(data.dataUrl || ''),
          lyrics: data.lyrics ? String(data.lyrics) : undefined,
          createdAt: timestampToIso(data.createdAt),
        };
      });
      return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  },

  async saveUserAsset(uidRaw: string, asset: GeneratedAsset): Promise<GeneratedAsset> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const assetId = sanitizeFirestoreId(asset.id, 'ast');
    const path = `users/${uid}/assets/${assetId}`;
    const { model } = sanitizeAssetForFirestore({ ...asset, id: assetId });

    try {
      const ref = doc(db, 'users', uid, 'assets', assetId);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          id: assetId,
          ownerId: uid,
          assetType: model.assetType,
          modelUsed: model.modelUsed,
          title: model.title,
          prompt: model.prompt,
          aspectRatio: model.aspectRatio || '',
          mimeType: model.mimeType,
          dataUrl: model.dataUrl,
          lyrics: model.lyrics || '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          title: model.title,
          prompt: model.prompt,
          lyrics: model.lyrics || '',
          updatedAt: serverTimestamp(),
        });
      }
      return { ...asset, id: assetId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async deleteUserAsset(uidRaw: string, assetIdRaw: string): Promise<void> {
    const uid = sanitizeFirestoreId(uidRaw, 'user');
    const assetId = sanitizeFirestoreId(assetIdRaw, 'ast');
    const path = `users/${uid}/assets/${assetId}`;
    try {
      await deleteDoc(doc(db, 'users', uid, 'assets', assetId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },
};
