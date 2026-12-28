export type NodeType =
  | 'webhook_trigger'
  | 'http_request'
  | 'transform'
  | 'filter'
  | 'delay'
  | 'slack_notify'
  | 'log'
  | 'email';

export interface NodeConfig {
  method?: string;
  url?: string;
  httpMethod?: string;
  headers?: Record<string, string>;
  body?: string;
  timeout?: number;
  retries?: number;
  mode?: 'js' | 'template';
  code?: string;
  template?: string;
  condition?: string;
  stopOnFalse?: boolean;
  delayMs?: number;
  webhookUrl?: string;
  slackMessage?: string;
  to?: string;
  subject?: string;
  emailBody?: string;
  message?: string;
  level?: 'info' | 'warn' | 'error';
}

export interface PipelineNode {
  id: string;
  type: NodeType;
  name: string;
  config: NodeConfig;
  position: { x: number; y: number };
}

export interface PipelineEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
}

export interface PipelineVersion {
  id: string;
  version: number;
  isActive: boolean;
  deployedAt: string | null;
  createdAt: string;
  nodes: PipelineNode[];
  edges: PipelineEdge[];
}

export interface Pipeline {
  id: string;
  name: string;
  description?: string;
  webhookKey: string;
  isDeployed: boolean;
  activeVersionId?: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  versions?: PipelineVersion[];
  activeVersion?: PipelineVersion;
  lastRun?: {
    status: 'RUNNING' | 'SUCCESS' | 'FAILED';
    startedAt: string;
    durationMs: number | null;
  } | null;
  successCount?: number;
  _count?: { runs: number; versions: number };
}

export interface NodeExecution {
  id: string;
  runId: string;
  nodeId: string;
  nodeName: string;
  nodeType: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'SKIPPED';
  input: unknown;
  output: unknown;
  error?: string;
  startedAt: string;
  durationMs: number | null;
}

export interface PipelineRun {
  id: string;
  pipelineId: string;
  versionId: string;
  status: 'RUNNING' | 'SUCCESS' | 'FAILED';
  trigger: {
    method: string;
    headers: Record<string, string>;
    body: unknown;
    query: Record<string, string>;
    timestamp: string;
  };
  error?: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  executions?: NodeExecution[];
}

export interface PipelineStats {
  total: number;
  success: number;
  failed: number;
  running: number;
  successRate: number;
  avgDurationMs: number;
  recentRuns: Array<{ status: string; startedAt: string; durationMs: number | null }>;
}

export interface LiveNodeStatus {
  runId: string;
  nodeId: string;
  status: string;
  data?: unknown;
  ts: number;
}

export type GuideStatus = 'READING' | 'EXPLAINING' | 'READY' | 'FAILED';

export interface GuideSummary {
  id: string;
  owner: string;
  repo: string;
  status: GuideStatus;
  note: string | null;
  createdAt: string;
}

export interface GuideCodeMap {
  groups: Array<{ id: string; files: string[]; entry: boolean }>;
  links: Array<{ from: string; to: string; count: number }>;
  services: Array<{ name: string; category: string; usedBy: string[] }>;
  hubs: Array<{ path: string; usedBy: number }>;
  filesRead: number;
  hiddenLinks: number;
}

export interface GuideFlowchart {
  nodes: Array<{ id: string; label: string; kind: 'start' | 'step' | 'decision' | 'data' | 'external' | 'end'; files: string[] }>;
  edges: Array<{ from: string; to: string; label: string }>;
}

/** Optional fields are missing from guides made before they existed. */
export interface GuideFacts {
  repo: {
    owner: string;
    repo: string;
    description: string | null;
    homepage: string | null;
    license: string | null;
    branch: string;
    commit: string;
    committedAt: string | null;
    stars?: number;
    forks?: number;
    openIssues?: number;
    topics?: string[];
    createdAt?: string | null;
    archived?: boolean;
    contributors?: Array<{ login: string; commits: number }>;
    commits?: Array<{ sha: string; title: string; author: string | null; date: string | null }>;
    release?: { tag: string; publishedAt: string | null } | null;
  };
  fileCount: number;
  testCount?: number;
  map?: GuideCodeMap | null;
  routes?: Array<{ method: string; route: string; path: string }>;
  models?: Array<{ name: string; path: string; links: string[] }>;
  incomplete: boolean;
  languages: Array<{ name: string; percent: number }>;
  stack: Array<{ name: string; category: string; path: string }>;
  folders: Array<{ path: string; files: number; tests: number }>;
  entryPoints: string[];
  commands: Array<{ command: string; runs: string; path: string }>;
  settings: Array<{ name: string; path: string }>;
  docs: string[];
}

export interface GuideExplanation {
  summary: string;
  architecture: string;
  flowchart?: GuideFlowchart;
  flow: Array<{ title: string; detail: string; files: string[] }>;
  components: Array<{ name: string; role: string; uses: string[]; files: string[] }>;
  readingOrder: Array<{ path: string; why: string }>;
  terms: Array<{ term: string; meaning: string }>;
  watchOuts: Array<{ point: string; files: string[] }>;
}

export interface Guide extends GuideSummary {
  facts: GuideFacts | null;
  explanation: GuideExplanation | null;
  filesRead: string[];
}
