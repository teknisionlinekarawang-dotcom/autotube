import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const channels = pgTable('channels', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  niche: text('niche').notNull(),
  subNiche: text('sub_niche').notNull(),
  audience: text('audience').notNull(),
  language: text('language').notNull(),
  styles: jsonb('styles').$type<string[]>().notNull(),
  format: text('format').notNull(),
  durationSec: integer('duration_sec').notNull(),
  tone: text('tone').notNull(),
  styleBible: text('style_bible').notNull(),
  voicePreset: jsonb('voice_preset')
    .$type<{
      voiceName: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
      speakingStyle: string;
      speed: 'lambat' | 'normal' | 'cepat';
    }>()
    .notNull(),
  createdAt: text('created_at').notNull(),
});

export const calendarItems = pgTable('calendar_items', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  channelId: text('channel_id').notNull(),
  date: text('date').notNull(),
  theme: text('theme').notNull(),
  workingTitle: text('working_title').notNull(),
  pillar: text('pillar').notNull(),
  potentialReason: text('potential_reason').notNull(),
  potentialScore: integer('potential_score').notNull(),
  competition: text('competition').notNull(),
  status: text('status').notNull(),
  packageId: text('package_id'),
  scheduledTime: text('scheduled_time'),
  approvedForSchedule: boolean('approved_for_schedule'),
  sources: jsonb('sources').$type<Array<{ title: string; uri: string }>>(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const videoPackages = pgTable('video_packages', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  calendarItemId: text('calendar_item_id').notNull(),
  channelId: text('channel_id').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const performanceEntries = pgTable('performance_entries', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  videoId: text('video_id').notNull(),
  videoTitle: text('video_title').notNull(),
  channelId: text('channel_id').notNull(),
  views: integer('views').notNull(),
  ctr: real('ctr').notNull(),
  watchTimeMin: integer('watch_time_min').notNull(),
  retention: real('retention').notNull(),
  subscribers: integer('subscribers').notNull(),
  date: text('date').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const promptTemplates = pgTable('prompt_templates', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  content: text('content').notNull(),
  createdAt: text('created_at').notNull(),
});

export const userSettings = pgTable('user_settings', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  activeChannelId: text('active_channel_id').notNull().default(''),
  onboarded: boolean('onboarded').notNull().default(false),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const generatedAssets = pgTable('generated_assets', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  assetType: text('asset_type').notNull(),
  modelUsed: text('model_used').notNull(),
  title: text('title').notNull(),
  prompt: text('prompt').notNull(),
  aspectRatio: text('aspect_ratio'),
  mimeType: text('mime_type').notNull(),
  dataUrl: text('data_url').notNull(),
  lyrics: text('lyrics'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const usersRelations = relations(users, ({ many, one }) => ({
  channels: many(channels),
  calendarItems: many(calendarItems),
  videoPackages: many(videoPackages),
  performanceEntries: many(performanceEntries),
  promptTemplates: many(promptTemplates),
  generatedAssets: many(generatedAssets),
  userSetting: one(userSettings, {
    fields: [users.id],
    references: [userSettings.userId],
  }),
}));

export const channelsRelations = relations(channels, ({ one }) => ({
  owner: one(users, {
    fields: [channels.userId],
    references: [users.id],
  }),
}));

export const calendarItemsRelations = relations(calendarItems, ({ one }) => ({
  owner: one(users, {
    fields: [calendarItems.userId],
    references: [users.id],
  }),
}));

export const videoPackagesRelations = relations(videoPackages, ({ one }) => ({
  owner: one(users, {
    fields: [videoPackages.userId],
    references: [users.id],
  }),
}));

export const performanceEntriesRelations = relations(performanceEntries, ({ one }) => ({
  owner: one(users, {
    fields: [performanceEntries.userId],
    references: [users.id],
  }),
}));

export const promptTemplatesRelations = relations(promptTemplates, ({ one }) => ({
  owner: one(users, {
    fields: [promptTemplates.userId],
    references: [users.id],
  }),
}));

export const generatedAssetsRelations = relations(generatedAssets, ({ one }) => ({
  owner: one(users, {
    fields: [generatedAssets.userId],
    references: [users.id],
  }),
}));
