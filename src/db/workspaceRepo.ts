import { desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  calendarItems,
  channels,
  generatedAssets,
  performanceEntries,
  promptTemplates,
  userSettings,
  videoPackages,
} from './schema.ts';
import { getOrCreateUser } from './users.ts';

export interface WorkspaceSnapshotPayload {
  channels: Array<{
    id: string;
    name: string;
    niche: string;
    subNiche: string;
    audience: string;
    language: string;
    styles: string[];
    format: 'shorts' | 'long';
    durationSec: number;
    tone: string;
    styleBible: string;
    voicePreset: {
      voiceName: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
      speakingStyle: string;
      speed: 'lambat' | 'normal' | 'cepat';
    };
    createdAt: string;
  }>;
  calendarItems: Array<{
    id: string;
    channelId: string;
    date: string;
    theme: string;
    workingTitle: string;
    pillar: string;
    potentialReason: string;
    potentialScore: number;
    competition: 'rendah' | 'sedang' | 'tinggi';
    status: string;
    packageId?: string;
    scheduledTime?: string;
    approvedForSchedule?: boolean;
    sources?: Array<{ title: string; uri: string }>;
  }>;
  packages: Array<Record<string, unknown> & { id: string; calendarItemId: string; channelId: string; updatedAt: string }>;
  performance: Array<{
    id: string;
    videoId: string;
    videoTitle: string;
    channelId: string;
    views: number;
    ctr: number;
    watchTimeMin: number;
    retention: number;
    subscribers: number;
    date: string;
  }>;
  templates: Array<{
    id: string;
    name: string;
    category: 'prompt' | 'gaya_naskah' | 'struktur_video';
    description: string;
    content: string;
    createdAt: string;
  }>;
  settings: Record<string, unknown>;
  activeChannelId: string;
  onboarded: boolean;
}

export async function getWorkspaceForUser(
  uid: string,
  email: string,
  displayName?: string | null
) {
  try {
    const userRow = await getOrCreateUser(uid, email, displayName);
    const [chRows, calRows, pkgRows, perfRows, tplRows, setRows] = await Promise.all([
      db.select().from(channels).where(eq(channels.userId, userRow.id)),
      db.select().from(calendarItems).where(eq(calendarItems.userId, userRow.id)),
      db.select().from(videoPackages).where(eq(videoPackages.userId, userRow.id)),
      db.select().from(performanceEntries).where(eq(performanceEntries.userId, userRow.id)),
      db.select().from(promptTemplates).where(eq(promptTemplates.userId, userRow.id)),
      db.select().from(userSettings).where(eq(userSettings.userId, userRow.id)),
    ]);

    const settingRow = setRows[0];
    return {
      hasRemoteData:
        chRows.length > 0 ||
        calRows.length > 0 ||
        pkgRows.length > 0 ||
        Boolean(settingRow?.onboarded),
      workspace: {
        channels: chRows.map((c) => ({
          id: c.id,
          name: c.name,
          niche: c.niche,
          subNiche: c.subNiche,
          audience: c.audience,
          language: c.language,
          styles: c.styles,
          format: c.format as 'shorts' | 'long',
          durationSec: c.durationSec,
          tone: c.tone,
          styleBible: c.styleBible,
          voicePreset: c.voicePreset,
          createdAt: c.createdAt,
        })),
        calendarItems: calRows.map((i) => ({
          id: i.id,
          channelId: i.channelId,
          date: i.date,
          theme: i.theme,
          workingTitle: i.workingTitle,
          pillar: i.pillar,
          potentialReason: i.potentialReason,
          potentialScore: i.potentialScore,
          competition: i.competition as 'rendah' | 'sedang' | 'tinggi',
          status: i.status,
          packageId: i.packageId || undefined,
          scheduledTime: i.scheduledTime || undefined,
          approvedForSchedule: i.approvedForSchedule ?? false,
          sources: i.sources || undefined,
        })),
        packages: pkgRows.map((p) => p.data),
        performance: perfRows.map((p) => ({
          id: p.id,
          videoId: p.videoId,
          videoTitle: p.videoTitle,
          channelId: p.channelId,
          views: p.views,
          ctr: p.ctr,
          watchTimeMin: p.watchTimeMin,
          retention: p.retention,
          subscribers: p.subscribers,
          date: p.date,
        })),
        templates: tplRows.map((t) => ({
          id: t.id,
          name: t.name,
          category: t.category as 'prompt' | 'gaya_naskah' | 'struktur_video',
          description: t.description,
          content: t.content,
          createdAt: t.createdAt,
        })),
        settings: settingRow?.settings || {},
        activeChannelId: settingRow?.activeChannelId || chRows[0]?.id || '',
        onboarded: Boolean(settingRow?.onboarded || chRows.length > 0),
      },
    };
  } catch (error) {
    console.error('Database query failed (getWorkspaceForUser):', error);
    throw new Error('Gagal memuat data workspace dari database.', { cause: error });
  }
}

export async function saveWorkspaceForUser(
  uid: string,
  email: string,
  displayName: string | null | undefined,
  payload: WorkspaceSnapshotPayload
) {
  try {
    const userRow = await getOrCreateUser(uid, email, displayName);
    await db.transaction(async (tx) => {
      await tx.delete(channels).where(eq(channels.userId, userRow.id));
      await tx.delete(calendarItems).where(eq(calendarItems.userId, userRow.id));
      await tx.delete(videoPackages).where(eq(videoPackages.userId, userRow.id));
      await tx.delete(performanceEntries).where(eq(performanceEntries.userId, userRow.id));
      await tx.delete(promptTemplates).where(eq(promptTemplates.userId, userRow.id));

      if (payload.channels.length > 0) {
        await tx.insert(channels).values(
          payload.channels.map((c) => ({
            id: c.id,
            userId: userRow.id,
            name: c.name,
            niche: c.niche,
            subNiche: c.subNiche,
            audience: c.audience,
            language: c.language,
            styles: c.styles,
            format: c.format,
            durationSec: c.durationSec,
            tone: c.tone,
            styleBible: c.styleBible,
            voicePreset: c.voicePreset,
            createdAt: c.createdAt,
          }))
        );
      }

      if (payload.calendarItems.length > 0) {
        await tx.insert(calendarItems).values(
          payload.calendarItems.map((i) => ({
            id: i.id,
            userId: userRow.id,
            channelId: i.channelId,
            date: i.date,
            theme: i.theme,
            workingTitle: i.workingTitle,
            pillar: i.pillar,
            potentialReason: i.potentialReason,
            potentialScore: i.potentialScore,
            competition: i.competition,
            status: i.status,
            packageId: i.packageId || null,
            scheduledTime: i.scheduledTime || null,
            approvedForSchedule: Boolean(i.approvedForSchedule),
            sources: i.sources || null,
          }))
        );
      }

      if (payload.packages.length > 0) {
        await tx.insert(videoPackages).values(
          payload.packages.map((p) => ({
            id: p.id,
            userId: userRow.id,
            calendarItemId: p.calendarItemId,
            channelId: p.channelId,
            data: p,
            updatedAt: p.updatedAt,
          }))
        );
      }

      if (payload.performance.length > 0) {
        await tx.insert(performanceEntries).values(
          payload.performance.map((e) => ({
            id: e.id,
            userId: userRow.id,
            videoId: e.videoId,
            videoTitle: e.videoTitle,
            channelId: e.channelId,
            views: e.views,
            ctr: e.ctr,
            watchTimeMin: e.watchTimeMin,
            retention: e.retention,
            subscribers: e.subscribers,
            date: e.date,
          }))
        );
      }

      if (payload.templates.length > 0) {
        await tx.insert(promptTemplates).values(
          payload.templates.map((t) => ({
            id: t.id,
            userId: userRow.id,
            name: t.name,
            category: t.category,
            description: t.description,
            content: t.content,
            createdAt: t.createdAt,
          }))
        );
      }

      await tx
        .insert(userSettings)
        .values({
          userId: userRow.id,
          activeChannelId: payload.activeChannelId || '',
          onboarded: Boolean(payload.onboarded),
          settings: payload.settings || {},
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: userSettings.userId,
          set: {
            activeChannelId: payload.activeChannelId || '',
            onboarded: Boolean(payload.onboarded),
            settings: payload.settings || {},
            updatedAt: new Date(),
          },
        });
    });
    return { saved: true };
  } catch (error) {
    console.error('Database query failed (saveWorkspaceForUser):', error);
    throw new Error('Gagal menyimpan workspace ke database.', { cause: error });
  }
}

export async function saveGeneratedAssetForUser(
  uid: string,
  email: string,
  displayName: string | null | undefined,
  asset: {
    id: string;
    assetType: 'video' | 'image' | 'music';
    modelUsed: string;
    title: string;
    prompt: string;
    aspectRatio?: string;
    mimeType: string;
    dataUrl: string;
    lyrics?: string;
  }
) {
  try {
    const userRow = await getOrCreateUser(uid, email, displayName);
    const inserted = await db
      .insert(generatedAssets)
      .values({
        id: asset.id,
        userId: userRow.id,
        assetType: asset.assetType,
        modelUsed: asset.modelUsed,
        title: asset.title,
        prompt: asset.prompt,
        aspectRatio: asset.aspectRatio || null,
        mimeType: asset.mimeType,
        dataUrl: asset.dataUrl,
        lyrics: asset.lyrics || null,
      })
      .onConflictDoUpdate({
        target: generatedAssets.id,
        set: {
          title: asset.title,
          prompt: asset.prompt,
          dataUrl: asset.dataUrl,
          lyrics: asset.lyrics || null,
        },
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database query failed (saveGeneratedAssetForUser):', error);
    throw new Error('Gagal menyimpan aset media ke database.', { cause: error });
  }
}

export async function listGeneratedAssetsForUser(uid: string, email: string) {
  try {
    const userRow = await getOrCreateUser(uid, email);
    return await db
      .select()
      .from(generatedAssets)
      .where(eq(generatedAssets.userId, userRow.id))
      .orderBy(desc(generatedAssets.createdAt));
  } catch (error) {
    console.error('Database query failed (listGeneratedAssetsForUser):', error);
    throw new Error('Gagal memuat riwayat aset media dari database.', { cause: error });
  }
}

export async function deleteGeneratedAssetForUser(
  uid: string,
  email: string,
  assetId: string
) {
  try {
    const userRow = await getOrCreateUser(uid, email);
    const rows = await db
      .select()
      .from(generatedAssets)
      .where(eq(generatedAssets.id, assetId));
    if (rows[0] && rows[0].userId === userRow.id) {
      await db.delete(generatedAssets).where(eq(generatedAssets.id, assetId));
    }
    return { deleted: true };
  } catch (error) {
    console.error('Database query failed (deleteGeneratedAssetForUser):', error);
    throw new Error('Gagal menghapus aset media dari database.', { cause: error });
  }
}
