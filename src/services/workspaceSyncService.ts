import type { PersistedWorkspace } from './storageService';
import type { CloudProjectSummary, GeneratedAsset } from '../types';
import { auth } from '../lib/firebase';
import {
  DEFAULT_PROJECT_ID,
  DEFAULT_PROJECT_NAME,
  firestoreService,
} from './firestoreService';

export { DEFAULT_PROJECT_ID, DEFAULT_PROJECT_NAME };

export const workspaceSyncService = {
  async ensureCurrentUserProfile(
    preferredProjectId = DEFAULT_PROJECT_ID,
    claimDetectedPlan?: 'standard' | 'plus' | 'pro' | null
  ): Promise<string> {
    const user = auth.currentUser;
    if (!user) return preferredProjectId;
    return firestoreService.ensureUserProfile(user, preferredProjectId, claimDetectedPlan);
  },

  async getUserAccountPlan(): Promise<{
    accountPlan: 'standard' | 'plus' | 'pro';
    planSource: 'claims' | 'manual' | 'default';
  }> {
    const user = auth.currentUser;
    if (!user) return { accountPlan: 'standard', planSource: 'default' };
    return firestoreService.getUserAccountPlan(user.uid);
  },

  async updateUserAccountPlan(
    accountPlan: 'standard' | 'plus' | 'pro',
    planSource: 'claims' | 'manual' | 'default' = 'manual'
  ): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    await firestoreService.updateUserAccountPlan(user.uid, accountPlan, planSource);
  },

  async listCloudProjects(): Promise<CloudProjectSummary[]> {
    const user = auth.currentUser;
    if (!user) return [];
    return firestoreService.listUserProjects(user.uid);
  },

  subscribeCloudProjects(onUpdate: (projects: CloudProjectSummary[]) => void): () => void {
    const user = auth.currentUser;
    if (!user) return () => {};
    return firestoreService.subscribeUserProjects(user.uid, onUpdate);
  },

  async setActiveProject(projectId: string): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    await firestoreService.setActiveProjectForUser(user.uid, projectId);
  },

  async fetchRemoteWorkspace(
    _token?: string,
    projectId = DEFAULT_PROJECT_ID
  ): Promise<{
    hasRemoteData: boolean;
    projectName: string;
    workspace: PersistedWorkspace;
  }> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Pengguna belum masuk dengan Google.');
    }
    const res = await firestoreService.loadProjectWorkspace(user.uid, projectId);
    return {
      hasRemoteData: res.exists,
      projectName: res.projectName,
      workspace: res.workspace,
    };
  },

  async saveRemoteWorkspace(
    _token: string,
    workspace: PersistedWorkspace,
    projectId = DEFAULT_PROJECT_ID,
    projectName = DEFAULT_PROJECT_NAME
  ): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    await firestoreService.saveProjectWorkspace(user.uid, projectId, projectName, workspace);
  },

  async createCloudProject(
    projectName: string,
    initialWorkspace: PersistedWorkspace
  ): Promise<string> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Masuk dengan Google terlebih dahulu untuk membuat proyek cloud.');
    }
    return firestoreService.createCloudProject(user.uid, projectName, initialWorkspace);
  },

  async renameCloudProject(projectId: string, newName: string): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    await firestoreService.renameCloudProject(user.uid, projectId, newName);
  },

  async deleteCloudProject(projectId: string): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    await firestoreService.deleteCloudProject(user.uid, projectId);
  },

  async fetchAssets(_token?: string): Promise<GeneratedAsset[]> {
    const user = auth.currentUser;
    if (!user) return [];
    return firestoreService.fetchUserAssets(user.uid);
  },

  async saveAsset(_token: string, asset: GeneratedAsset): Promise<GeneratedAsset> {
    const user = auth.currentUser;
    if (!user) return asset;
    return firestoreService.saveUserAsset(user.uid, asset);
  },

  async deleteAsset(_token: string, assetId: string): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    await firestoreService.deleteUserAsset(user.uid, assetId);
  },
};
