import { sql } from 'drizzle-orm';
import { pgTable, pgEnum, text, uuid, integer, boolean, jsonb, timestamp, date,
  index, uniqueIndex, unique, check, primaryKey, foreignKey, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import type { Graph } from '@app/core';

const id = () => uuid('id').primaryKey().$defaultFn(() => uuidv7());
const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () => ts('updated_at').notNull().defaultNow().$onUpdate(() => new Date());

export const planEnum = pgEnum('plan', ['free', 'starter', 'growth']);
export const roleEnum = pgEnum('member_role', ['owner', 'admin', 'editor', 'viewer']);
export const connectionStatus = pgEnum('connection_status', ['active', 'broken', 'revoked']);
export const workflowStatus = pgEnum('workflow_status', ['draft', 'active', 'paused']);
export const runSource = pgEnum('run_source', ['webhook', 'test', 'replay']);
export const runStatus = pgEnum('run_status',
  ['queued', 'running', 'held_quota', 'succeeded', 'failed', 'needs_review', 'cancelled']);
export const stepStatus = pgEnum('step_status',
  ['queued', 'running', 'waiting', 'succeeded', 'failed', 'skipped', 'needs_review']);

// ── Identity & tenancy ─────────────────────────────────────────────
export const users = pgTable('users', {
  id: text('id').primaryKey(), // Better Auth issues text ids
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: createdAt(), updatedAt: updatedAt(),
});

export const workspaces = pgTable('workspaces', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  plan: planEnum('plan').notNull().default('free'),
  taxId: text('tax_id'), // VAT, GST or sales tax number, for business invoices
  billingProvider: text('billing_provider'), // who charges this customer: 'stripe', 'razorpay', …
  billingSubscriptionId: text('billing_subscription_id'),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [
  unique('workspaces_billing_uq').on(t.billingProvider, t.billingSubscriptionId),
  // NULLs count as different, so a subscription without a provider would slip past the unique rule.
  check('workspaces_billing_ck', sql`(${t.billingProvider} is null) = (${t.billingSubscriptionId} is null)`),
]);

export const workspaceMembers = pgTable('workspace_members', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: roleEnum('role').notNull().default('editor'),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index('members_user_idx').on(t.userId)]);

// ── Encrypted credentials ──────────────────────────────────────────
export const connections = pgTable('connections', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(), // 'whatsapp_cloud', 'shippo', …
  name: text('name').notNull(),
  externalAccountId: text('external_account_id'), // shop domain, WABA id
  secretEnc: text('secret_enc').notNull(), // "k1.iv.tag.ciphertext"
  expiresAt: ts('expires_at'),
  status: connectionStatus('status').notNull().default('active'),
  lastError: text('last_error'),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [
  unique('connections_ws_id_uq').on(t.workspaceId, t.id), // target of the tenant-safe FK
  index('connections_account_idx').on(t.provider, t.externalAccountId),
  index('connections_refresh_idx').on(t.expiresAt).where(sql`status = 'active'`),
]);

// ── Workflows ──────────────────────────────────────────────────────
export const workflows = pgTable('workflows', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  status: workflowStatus('status').notNull().default('draft'),
  draftGraph: jsonb('draft_graph').$type<Graph>().notNull(), // autosaved by the editor
  activeVersionId: uuid('active_version_id')
    .references((): AnyPgColumn => workflowVersions.id, { onDelete: 'set null' }),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [index('workflows_ws_idx').on(t.workspaceId, t.updatedAt.desc())]);

export const workflowVersions = pgTable('workflow_versions', { // immutable, created on publish
  id: id(),
  workflowId: uuid('workflow_id').notNull().references(() => workflows.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  graph: jsonb('graph').$type<Graph>().notNull(),
  publishedBy: text('published_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('versions_uq').on(t.workflowId, t.version)]);

// Lookup table written on publish. The engine executes `graph`, never this.
// It answers "which workflows use this connection?" and blocks deleting one in use.
export const workflowSteps = pgTable('workflow_steps', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  versionId: uuid('version_id').notNull().references(() => workflowVersions.id, { onDelete: 'cascade' }),
  nodeId: text('node_id').notNull(),
  stepKey: text('step_key').notNull(), // the name used in {{steps.<key>}}
  nodeType: text('node_type').notNull(),
  connectionId: uuid('connection_id'),
}, (t) => [
  uniqueIndex('steps_node_uq').on(t.versionId, t.nodeId),
  uniqueIndex('steps_key_uq').on(t.versionId, t.stepKey),
  index('steps_connection_idx').on(t.connectionId),
  // Composite FK: the database itself rejects using another tenant's connection.
  foreignKey({ columns: [t.workspaceId, t.connectionId],
    foreignColumns: [connections.workspaceId, connections.id] }),
]);

// ── Triggers ───────────────────────────────────────────────────────
export const webhookEndpoints = pgTable('webhook_endpoints', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  workflowId: uuid('workflow_id').notNull().unique().references(() => workflows.id, { onDelete: 'cascade' }),
  key: text('key').notNull().unique(), // 32 random bytes, base64url
  nodeType: text('node_type').notNull(),
  config: jsonb('config').notNull().default({}),
  secretEnc: text('secret_enc'),
  connectionId: uuid('connection_id'),
  createdAt: createdAt(),
}, (t) => [
  index('endpoints_connection_idx').on(t.connectionId),
  foreignKey({ columns: [t.workspaceId, t.connectionId], // tenant-safe, as in workflow_steps
    foreignColumns: [connections.workspaceId, connections.id] }),
]);

export const triggerEvents = pgTable('trigger_events', { // dedupe ledger, kept 30 days
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  endpointId: uuid('endpoint_id').notNull().references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
  dedupeKey: text('dedupe_key').notNull(),
  receivedAt: ts('received_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('events_dedupe_uq').on(t.endpointId, t.dedupeKey),
  index('events_received_idx').on(t.receivedAt),
]);

// ── Execution ──────────────────────────────────────────────────────
export const executionRuns = pgTable('execution_runs', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  workflowId: uuid('workflow_id').notNull().references(() => workflows.id, { onDelete: 'cascade' }),
  versionId: uuid('version_id').notNull().references(() => workflowVersions.id, { onDelete: 'cascade' }),
  triggerEventId: uuid('trigger_event_id').unique()
    .references(() => triggerEvents.id, { onDelete: 'set null' }),
  replayOf: uuid('replay_of'),
  source: runSource('source').notNull(),
  status: runStatus('status').notNull().default('queued'),
  triggerData: jsonb('trigger_data').notNull(),
  error: text('error'),
  createdAt: createdAt(), updatedAt: updatedAt(), finishedAt: ts('finished_at'),
}, (t) => [
  index('runs_workflow_idx').on(t.workflowId, t.createdAt.desc()),
  index('runs_ws_idx').on(t.workspaceId, t.createdAt.desc()),
  index('runs_open_idx').on(t.updatedAt).where(sql`status in ('queued', 'running')`), // sweeper
  index('runs_held_idx').on(t.workspaceId).where(sql`status = 'held_quota'`),
]);

// One row per (run, node): both the live state and the log.
export const executionStepLogs = pgTable('execution_step_logs', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  runId: uuid('run_id').notNull().references(() => executionRuns.id, { onDelete: 'cascade' }),
  nodeId: text('node_id').notNull(),
  stepKey: text('step_key').notNull(),
  nodeType: text('node_type').notNull(),
  status: stepStatus('status').notNull().default('queued'),
  attempt: integer('attempt').notNull().default(0),
  attemptErrors: jsonb('attempt_errors').$type<{ attempt: number; at: string; message: string }[]>()
    .notNull().default([]),
  branch: text('branch'), // 'true' | 'false' for filters
  input: jsonb('input'),  // after templating, secrets never included
  output: jsonb('output'),
  error: text('error'),
  nextAttemptAt: ts('next_attempt_at'),
  leaseUntil: ts('lease_until'),
  startedAt: ts('started_at'), finishedAt: ts('finished_at'), createdAt: createdAt(),
}, (t) => [
  uniqueIndex('step_logs_run_node_uq').on(t.runId, t.nodeId),
  index('step_logs_due_idx').on(t.nextAttemptAt).where(sql`status in ('queued', 'waiting')`),
  index('step_logs_lease_idx').on(t.leaseUntil).where(sql`status = 'running'`),
]);

export const usagePeriods = pgTable('usage_periods', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  periodStart: date('period_start').notNull(), // billing-cycle start, UTC
  tasksUsed: integer('tasks_used').notNull().default(0),
  tasksLimit: integer('tasks_limit').notNull(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.periodStart] })]);
