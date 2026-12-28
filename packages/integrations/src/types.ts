import type { IncomingHttpHeaders } from 'node:http';
import type { z } from 'zod';

interface NodeMeta {
  /** "app.node". Permanent once shipped: saved workflows refer to it. */
  type: `${string}.${string}`;
  name: string;
  description: string;
  icon: string;
  /** ID of the ConnectionDef this node needs, if any. */
  connection?: string;
  /** Drives the variable picker before the first run. */
  sampleOutput: unknown;
}

export interface TriggerEvent {
  /** Identifies this delivery. The same key twice on one endpoint is processed once. */
  dedupeKey: string;
  output: { event: string; payload: unknown };
}

export interface TriggerRequest {
  /** Exact bytes received. Signatures are computed over these. */
  raw: Buffer;
  headers: IncomingHttpHeaders;
}

export interface TriggerNode<C extends z.ZodType = z.ZodType> extends NodeMeta {
  kind: 'trigger';
  /** 'app': one URL serves every tenant (Shopify, Meta). */
  delivery: 'per_workflow' | 'app';
  config: C;
  setupGuide?: string;
  verify(request: TriggerRequest & { secret: string | null }): boolean;
  /** Returns null for a valid event this workflow doesn't want. Throws if the body can't be read. */
  parse(request: TriggerRequest & { config: z.output<C> }): TriggerEvent | null;
}

export interface ActionContext<Input, Credentials> {
  input: Input;
  credentials: Credentials;
  /** The same across every attempt of this step. */
  idempotencyKey: string;
  /** When the step first became ready, across every attempt. */
  queuedAt: Date;
  /** Blocks internal addresses. Never use the global fetch in an adapter. */
  fetch: typeof globalThis.fetch;
  signal: AbortSignal;
}

export type ActionResult =
  | { output: unknown; branch?: string }
  /** Pauses the step without holding a worker; it runs again at that time. */
  | { waitUntil: Date };

/** 'unsafe': repeating the call could send or create something twice. */
export type RetrySafety = 'safe' | 'unsafe';

// Credentials are typed by each adapter and checked against its ConnectionDef.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface ActionNode<I extends z.ZodType = z.ZodType, Credentials = any> extends NodeMeta {
  kind: 'action';
  /** Checked after templates are filled in. Also generates the config form. */
  input: I;
  retrySafety: RetrySafety;
  /** Overrides retrySafety when it depends on the input, as with HTTP methods. */
  retrySafetyFor?(input: z.output<I>): RetrySafety;
  billable: boolean;
  /** Default 30 s, at most 60 s. */
  timeoutMs?: number;
  /** 'null' lets a step see that a value is missing instead of failing. */
  missingValues?: 'error' | 'null';
  /** Hides secrets the user typed into the config before the input is logged. */
  redactInput?(input: z.output<I>): unknown;
  run(context: ActionContext<z.output<I>, Credentials>): Promise<ActionResult>;
}

export type IntegrationNode = TriggerNode | ActionNode;

export interface ConnectionDef<S extends z.ZodType = z.ZodType> {
  id: string;
  name: string;
  auth: 'api_key' | 'oauth2';
  schema: S;
  test(credentials: z.output<S>, fetch: typeof globalThis.fetch): Promise<{ accountId?: string; label: string }>;
  refresh?(credentials: z.output<S>, fetch: typeof globalThis.fetch): Promise<{ credentials: z.output<S>; expiresAt: Date }>;
}

export const defineTrigger = <C extends z.ZodType>(node: TriggerNode<C>) => node;
export const defineAction = <Credentials = null>() => <I extends z.ZodType>(node: ActionNode<I, Credentials>) => node;

export const retrySafetyOf = (action: ActionNode, input: unknown): RetrySafety =>
  action.retrySafetyFor?.(input) ?? action.retrySafety;
