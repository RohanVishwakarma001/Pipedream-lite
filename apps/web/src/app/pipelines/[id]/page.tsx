'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import useSWR, { useSWRConfig } from 'swr';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft,
  Save,
  Rocket,
  Play,
  Download,
  History,
  Copy,
  Loader2,
  RotateCcw,
  Terminal,
  X,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { api } from '@/lib/api';
import { cn, copyToClipboard, getWebhookUrl, formatDuration, timeAgo } from '@/lib/utils';
import { PANEL, SPRING } from '@/lib/motion';
import { ExecutionLogViewer } from '@/components/pipeline/ExecutionLogViewer';
import {
  Button,
  Collapse,
  CopyGlyph,
  Kbd,
  PulseDot,
  SlidingPill,
  useModKey,
} from '@/components/motion-primitives';
import { useCommandActions } from '@/components/shell/command-context';
import { ConfirmDialog } from '@/components/ui/Modal';
import { NodeGlyph } from '@/components/ui/Monogram';
import { DeployBadge, StatusBadge } from '@/components/ui/StatusBadge';
import { useRunSocket, usePipelineSocket } from '@/hooks/useWebSocket';
import type { PipelineNode, PipelineEdge, LiveNodeStatus, PipelineRun } from '@/types';

const PipelineCanvas = dynamic(
  () => import('@/components/pipeline/PipelineCanvas').then((m) => m.PipelineCanvas),
  { ssr: false, loading: () => <Loading /> }
);

const SAMPLE_PAYLOAD = `{
  "event": "payment.captured",
  "order_id": "ORD-88241",
  "amount": 1499,
  "currency": "INR",
  "customer": "Ananya Iyer"
}`;

function Loading() {
  return (
    <div role="status" aria-label="Loading" className="flex h-full flex-1 items-center justify-center bg-canvas">
      <Loader2 className="h-5 w-5 animate-spin text-faint" />
    </div>
  );
}

function isJson(text: string) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The version to open: whichever happened last, a save or a deploy/rollback.
 * Preferring the active version would hide edits saved since the last deploy.
 */
function currentVersion(data: any) {
  const latest = data.versions?.[0];
  const active = data.activeVersion;
  if (!active || !latest) return active || latest;
  return new Date(latest.createdAt) > new Date(active.deployedAt ?? 0) ? latest : active;
}

/** A right-hand panel. Sits beside the canvas on wide screens and over it on small ones. */
function SidePanel({
  title,
  badge,
  width,
  onClose,
  children,
}: {
  title: string;
  badge?: React.ReactNode;
  width: number;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <motion.section
      aria-label={title}
      initial={{ width: 0, opacity: 0 }}
      animate={{ width, opacity: 1 }}
      exit={{ width: 0, opacity: 0 }}
      transition={PANEL}
      className="absolute inset-y-0 right-0 z-30 max-w-full flex-shrink-0 overflow-hidden border-l border-line bg-surface lg:relative"
    >
      <div className="flex h-full max-w-[100vw] flex-col" style={{ width }}>
        <div className="flex h-12 flex-shrink-0 items-center justify-between border-b border-line pl-4 pr-2">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-medium tracking-normal">{title}</h2>
            {badge}
          </div>
          <Button variant="ghost" size="icon" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
        {children}
      </div>
    </motion.section>
  );
}

/** Keyed by pipeline, so unsaved steps from one can never be saved into another. */
export default function PipelineEditorPage() {
  const params = useParams();
  const id = params.id as string;
  return <PipelineEditor key={id} id={id} />;
}

function PipelineEditor({ id }: { id: string }) {
  const [currentNodes, setCurrentNodes] = useState<PipelineNode[]>([]);
  const [currentEdges, setCurrentEdges] = useState<PipelineEdge[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testPayload, setTestPayload] = useState(SAMPLE_PAYLOAD);
  const [showTestPanel, setShowTestPanel] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [showRunLog, setShowRunLog] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [liveNodeStatuses, setLiveNodeStatuses] = useState<
    Record<string, { status: string; data?: unknown; startedAt?: number; durationMs?: number }>
  >({});
  const [rollbackTo, setRollbackTo] = useState<{ id: string; version: number } | null>(null);
  const [activeRun, setActiveRun] = useState<PipelineRun | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  // The saved version on the canvas. Deploy names it, so what goes live is always what you see.
  const shownVersionId = useRef<string>();
  // A save that failed here may still reach the server later. Reloading could then replace newer work with it.
  const keepCanvas = useRef(false);

  const loadVersion = (data: any) => {
    const v = currentVersion(data);
    if (v && !isDirty && !keepCanvas.current) {
      shownVersionId.current = v.id;
      setCurrentNodes(v.nodes || []);
      setCurrentEdges(v.edges || []);
    }
  };

  const { data: pipeline, error: loadError, mutate } = useSWR(
    id ? `pipeline-${id}` : null,
    () => api.pipelines.get(id),
    { onSuccess: loadVersion }
  );

  // Coming back within SWR's dedupe window serves the cache without calling onSuccess.
  // Load from it once, or the canvas would open empty.
  const hydrated = useRef(false);
  useEffect(() => {
    if (!pipeline || hydrated.current) return;
    hydrated.current = true;
    loadVersion(pipeline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pipeline]);

  const { mutate: mutateKey } = useSWRConfig();
  const mod = useModKey();

  const { data: versionsData, mutate: mutateVersions } = useSWR(
    showVersions ? `versions-${id}` : null,
    () => api.pipelines.versions(id)
  );

  const { data: runsData, mutate: mutateRuns } = useSWR(
    showRunLog ? `runs-${id}` : null,
    () => api.pipelines.runs(id),
    { refreshInterval: activeRunId ? 2000 : 0 }
  );

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  }, []);

  // WebSocket — subscribe to run events
  useRunSocket(
    activeRunId,
    (evt: LiveNodeStatus) => {
      setLiveNodeStatuses((prev) => {
        // Step latency is the gap between the server's own RUNNING and final timestamps.
        const startedAt = evt.status === 'RUNNING' ? evt.ts : prev[evt.nodeId]?.startedAt;
        const durationMs =
          evt.status !== 'RUNNING' && startedAt !== undefined ? evt.ts - startedAt : undefined;
        return {
          ...prev,
          [evt.nodeId]: { status: evt.status, data: evt.data, startedAt, durationMs },
        };
      });
    },
    (evt) => {
      if (evt.status === 'SUCCESS' || evt.status === 'FAILED') {
        setActiveRunId(null);
        mutateRuns();
        showToast(
          evt.status === 'SUCCESS' ? 'Run succeeded' : 'Run failed',
          evt.status === 'SUCCESS' ? 'success' : 'error'
        );
      }
    }
  );

  usePipelineSocket(id, (evt) => {
    if (evt.status === 'RUNNING') {
      setActiveRunId(evt.runId);
      setLiveNodeStatuses({});
      setShowRunLog(true);
      mutateRuns();
    }
  });

  const onCanvasChange = useCallback((nodes: PipelineNode[], edges: PipelineEdge[]) => {
    setCurrentNodes(nodes);
    setCurrentEdges(edges);
    setIsDirty(true);
  }, []);

  /** Returns the ID of the version it saved, or null if it couldn't. */
  const handleSave = async (): Promise<string | null> => {
    if (!pipeline) return null;
    setSaving(true);
    try {
      const { savedVersionId } = await api.pipelines.update(id, {
        name: pipeline.name,
        description: pipeline.description,
        tags: pipeline.tags,
        nodes: currentNodes,
        edges: currentEdges,
      });
      setIsDirty(false);
      mutate();
      mutateVersions();
      pendingTest.current = null;
      shownVersionId.current = savedVersionId;
      showToast('Saved');
      return savedVersionId;
    } catch (e: any) {
      keepCanvas.current = true;
      showToast(e.message, 'error');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleDeploy = async () => {
    // If the save failed, deploying now would put the previous version live.
    if (isDirty && !(await handleSave())) return;
    setDeploying(true);
    try {
      const result = await api.pipelines.deploy(id, shownVersionId.current);
      mutate();
      mutateKey('pipelines');
      showToast(`Deployed v${result.version}. The webhook is live.`);
    } catch (e: any) {
      showToast(e.message, 'error');
    } finally {
      setDeploying(false);
    }
  };

  // The last test that got no answer. Trying it again reuses its key, so its steps can't run twice.
  const pendingTest = useRef<{ key: string; payload: string } | null>(null);

  const handleTest = async () => {
    setTesting(true);
    setLiveNodeStatuses({});
    setShowRunLog(true);
    try {
      let payload: unknown = {};
      try {
        payload = JSON.parse(testPayload);
      } catch {}
      if (pendingTest.current?.payload !== testPayload) {
        pendingTest.current = { key: `${Date.now()}-${Math.random()}`, payload: testPayload };
      }
      const result = await api.pipelines.test(id, payload, pendingTest.current!.key);
      pendingTest.current = null;
      mutateRuns();
      // An earlier try may have finished already, and then no more live updates will come.
      const done = result.duplicate && (await api.pipelines.run(id, result.runId)).status !== 'RUNNING';
      if (done) showToast('That test had already run. See the log.');
      else setActiveRunId(result.runId);
    } catch (e: any) {
      showToast(e.message, 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleRollback = async (versionId: string, version: number) => {
    try {
      await api.pipelines.rollback(id, versionId);
      keepCanvas.current = false;
      mutate();
      mutateVersions();
      setShowVersions(false);
      showToast(`Rolled back to v${version}`);
    } catch (e: any) {
      showToast(e.message, 'error');
    }
  };

  const handleExport = () => {
    if (!pipeline) return;
    api.pipelines.export(id, pipeline.name).catch((e: any) => showToast(e.message, 'error'));
  };

  const handleCopyWebhook = () => {
    if (!pipeline) return;
    copyToClipboard(getWebhookUrl(pipeline.webhookKey));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const toggleVersions = () => {
    setShowVersions(!showVersions);
    setShowTestPanel(false);
  };
  const toggleTest = () => {
    setShowTestPanel(!showTestPanel);
    setShowVersions(false);
  };

  const canSave = Boolean(pipeline) && isDirty && !saving;

  useCommandActions([
    { id: 'save', label: 'Save', icon: Save, run: handleSave, keys: [mod, 'S'], disabled: !canSave },
    { id: 'deploy', label: 'Deploy', icon: Rocket, run: handleDeploy, disabled: !pipeline || deploying },
    { id: 'test', label: 'Run test', icon: Play, run: handleTest, disabled: !pipeline || testing },
    { id: 'payload', label: 'Edit test payload', icon: Play, run: toggleTest },
    { id: 'logs', label: showRunLog ? 'Hide run logs' : 'Show run logs', icon: Terminal, run: () => setShowRunLog(!showRunLog) },
    { id: 'versions', label: 'Version history', icon: History, run: toggleVersions },
    { id: 'export', label: 'Export as Node.js script', icon: Download, run: handleExport, disabled: !pipeline },
    { id: 'copy', label: 'Copy webhook URL', icon: Copy, run: handleCopyWebhook, disabled: !pipeline?.isDeployed },
  ]);

  const saveRef = useRef<() => void>();
  saveRef.current = canSave ? handleSave : undefined;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRef.current?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!pipeline) {
    return (
      <div className="flex h-[calc(100dvh-3rem)]">
        {loadError ? (
          <div role="alert" className="m-auto max-w-sm p-6 text-center">
            <h1 className="text-lg font-semibold">Couldn’t open this pipeline</h1>
            <p className="mt-2 text-sm text-muted">{loadError.message}</p>
            <Button onClick={() => mutate()} className="mt-5">
              Try again
            </Button>
          </div>
        ) : (
          <Loading />
        )}
      </div>
    );
  }

  const liveEntries = Object.entries(liveNodeStatuses);
  const payloadOk = isJson(testPayload);
  const views = [
    { id: 'logs', label: 'Logs', icon: Terminal, on: showRunLog, toggle: () => setShowRunLog(!showRunLog) },
    { id: 'versions', label: 'Versions', icon: History, on: showVersions, toggle: toggleVersions },
    { id: 'test', label: 'Test', icon: Play, on: showTestPanel, toggle: toggleTest },
  ];

  return (
    <div className="flex h-[calc(100dvh-3rem)] flex-col overflow-hidden">
      {/* Editor toolbar */}
      <div className="flex flex-shrink-0 flex-wrap items-center gap-x-2 gap-y-2 border-b border-line bg-surface px-3 py-2">
        <Link
          href="/pipelines"
          aria-label="Back to pipelines"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors duration-150 ease-swift hover:bg-white/[0.06] hover:text-fg"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>

        <div className="min-w-0 flex-1 basis-40">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-sm font-semibold tracking-[-0.01em]">{pipeline.name}</h1>
            <DeployBadge live={pipeline.isDeployed} />
          </div>
          <div className="data mt-0.5 text-2xs text-faint">
            {currentNodes.length} {currentNodes.length === 1 ? 'step' : 'steps'}
            {isDirty && <span className="text-queued-soft"> · unsaved changes</span>}
          </div>
        </div>

        {pipeline.isDeployed && (
          <Button variant="ghost" onClick={handleCopyWebhook} className="hidden lg:inline-flex">
            <CopyGlyph copied={copied} />
            {copied ? 'Copied' : 'Webhook URL'}
          </Button>
        )}

        <div className="flex w-full items-center gap-1.5 sm:w-auto">
          <div role="group" aria-label="Panels" className="flex rounded-lg border border-line bg-well p-0.5">
            {views.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={v.on}
                onClick={v.toggle}
                className={cn(
                  'relative flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium sm:px-2.5 transition-colors duration-150 ease-swift',
                  v.on ? 'text-fg' : 'text-muted hover:text-fg'
                )}
              >
                <AnimatePresence initial={false}>
                  {v.on && (
                    <motion.span
                      aria-hidden
                      initial={{ opacity: 0, scale: 0.92 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.92 }}
                      transition={SPRING}
                      className="absolute inset-0 rounded-md border border-line bg-white/[0.08] shadow-highlight"
                    />
                  )}
                </AnimatePresence>
                <v.icon className="relative hidden h-3.5 w-3.5 min-[420px]:block" strokeWidth={1.75} />
                <span className="relative">{v.label}</span>
              </button>
            ))}
          </div>

          <Button variant="ghost" size="icon" aria-label="Export as Node.js script" title="Export as Node.js script" onClick={handleExport}>
            <Download className="h-3.5 w-3.5" />
          </Button>

          <Button onClick={handleSave} disabled={!canSave} className="ml-auto sm:ml-0">
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            <span className="hidden min-[420px]:inline">Save</span>
          </Button>

          <Button variant="primary" onClick={handleDeploy} disabled={deploying}>
            {deploying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rocket className="h-3.5 w-3.5" />}
            Deploy
          </Button>
        </div>
      </div>

      {/* Test payload */}
      <Collapse open={showTestPanel} className="flex-shrink-0 border-b border-line bg-surface">
        <div className="flex flex-col gap-3 p-4 md:flex-row md:items-end md:gap-5">
          <div className="min-w-0 flex-1">
            <label htmlFor="test-payload" className="mb-1.5 flex items-center justify-between text-xs font-medium text-muted">
              Test payload (JSON)
              {!payloadOk && (
                <span className="font-normal text-queued-soft">
                  Not valid JSON. An empty payload will be sent.
                </span>
              )}
            </label>
            <textarea
              id="test-payload"
              value={testPayload}
              onChange={(e) => setTestPayload(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.shiftKey) {
                  e.preventDefault();
                  if (!testing) handleTest();
                }
              }}
              rows={7}
              spellCheck={false}
              className={cn('field data resize-none text-xs leading-5', !payloadOk && 'border-queued/50')}
            />
          </div>
          <div className="flex items-center justify-between gap-4 md:w-52 md:flex-col md:items-start">
            <p className="text-xs text-faint">
              Runs the latest saved version for real, deployed or not. Messages will be sent.
            </p>
            <Button variant="primary" onClick={handleTest} disabled={testing}>
              {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              Run test
              <Kbd className="border-black/15 bg-black/[0.06] text-canvas/70">⇧⏎</Kbd>
            </Button>
          </div>
        </div>
      </Collapse>

      {/* Canvas and side panels */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <PipelineCanvas
          initialNodes={currentNodes}
          initialEdges={currentEdges}
          liveStatuses={liveNodeStatuses}
          onChange={onCanvasChange}
        />

        <AnimatePresence>
          {showVersions && (
            <SidePanel key="versions" title="Versions" width={288} onClose={() => setShowVersions(false)}>
              <div className="flex-1 overflow-y-auto">
                {!versionsData && (
                  <div className="flex justify-center py-10">
                    <Loader2 className="h-4 w-4 animate-spin text-faint" />
                  </div>
                )}
                <ol>
                  {versionsData?.map((v: any) => (
                    <li key={v.id} className="group flex items-center gap-3 border-b border-line px-4 py-3">
                      <PulseDot tone={v.isActive ? 'live' : 'idle'} ping={v.isActive && pipeline.isDeployed} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-sm">
                          <span className="data font-medium">v{v.version}</span>
                          {v.isActive && <span className="text-xs text-live-soft">Active</span>}
                        </div>
                        <div className="mt-0.5 text-xs text-faint">
                          {v.deployedAt ? `Deployed ${timeAgo(v.deployedAt)}` : `Saved ${timeAgo(v.createdAt)}`}
                          , <span className="data">{v._count?.runs ?? 0}</span> runs
                        </div>
                      </div>
                      {!v.isActive && (
                        <Button
                          onClick={() => setRollbackTo({ id: v.id, version: v.version })}
                          aria-label={`Roll back to version ${v.version}`}
                          className="h-7"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Roll back
                        </Button>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            </SidePanel>
          )}

          {showRunLog && (
            <SidePanel
              key="logs"
              title="Run logs"
              width={352}
              onClose={() => setShowRunLog(false)}
              badge={
                activeRunId && (
                  <span className="flex items-center gap-2 text-xs text-live-soft">
                    <PulseDot />
                    Running
                  </span>
                )
              }
            >
              {/* Recent runs */}
              <div className="max-h-52 flex-shrink-0 overflow-y-auto border-b border-line p-1.5">
                {!runsData && <p className="py-4 text-center text-xs text-faint">Loading runs…</p>}
                {runsData?.runs?.slice(0, 5).map((run: any) => {
                  const selected = !activeRunId && liveEntries.length === 0 && activeRun?.id === run.id;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={async () => {
                        const full = await api.pipelines.run(id, run.id);
                        setActiveRun(full);
                        setActiveRunId(null);
                        setLiveNodeStatuses({});
                      }}
                      className="relative flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left transition-colors duration-150 ease-swift hover:bg-white/[0.04]"
                    >
                      {selected && <SlidingPill id="active-run" />}
                      <StatusBadge status={run.status} className="relative" />
                      <span className="data relative min-w-0 flex-1 truncate text-xs text-muted">
                        {timeAgo(run.startedAt)}
                      </span>
                      <span className="data relative text-xs text-faint">{formatDuration(run.durationMs)}</span>
                    </button>
                  );
                })}
                {runsData?.runs?.length === 0 && (
                  <p className="px-4 py-4 text-center text-xs text-muted">
                    No runs yet. Send a test payload to start one.
                  </p>
                )}
                {runsData?.runs?.length > 0 && (
                  <Link
                    href={`/pipelines/${id}/logs`}
                    className="flex h-9 items-center rounded-md px-2.5 text-xs text-muted transition-colors duration-150 ease-swift hover:bg-white/[0.04] hover:text-fg"
                  >
                    See all <span className="data mx-1">{runsData.total}</span> {runsData.total === 1 ? 'run' : 'runs'}
                  </Link>
                )}
              </div>

              {/* Steps: the live run first, then whichever run was picked */}
              <div className="flex-1 overflow-y-auto" aria-live="polite">
                {activeRunId || liveEntries.length > 0 ? (
                  <ul>
                    <AnimatePresence initial={false}>
                      {liveEntries.map(([nodeId, s]) => {
                        const node = currentNodes.find((n) => n.id === nodeId);
                        return (
                          <motion.li
                            key={nodeId}
                            initial={{ opacity: 0, x: 24 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0 }}
                            transition={PANEL}
                            className="flex items-center gap-2.5 border-b border-line px-4 py-2.5"
                          >
                            <NodeGlyph type={node?.type ?? 'log'} hints={[node?.name, node?.config.url]} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm">{node?.name ?? nodeId}</span>
                              {s.durationMs !== undefined && (
                                <span className="data block text-2xs text-faint">
                                  {s.durationMs < 1 ? '<1ms' : formatDuration(s.durationMs)}
                                </span>
                              )}
                            </span>
                            <StatusBadge status={s.status} />
                          </motion.li>
                        );
                      })}
                    </AnimatePresence>
                    {liveEntries.length === 0 && (
                      <li className="px-4 py-10 text-center text-sm text-muted">Waiting for the run to start…</li>
                    )}
                    {!activeRunId && (
                      <li className="px-4 py-4 text-center text-xs text-faint">
                        Finished. Pick the run above to see its payloads.
                      </li>
                    )}
                  </ul>
                ) : activeRun ? (
                  <ExecutionLogViewer
                    key={activeRun.id}
                    executions={activeRun.executions || []}
                    liveStatuses={liveNodeStatuses}
                  />
                ) : (
                  <p className="px-6 py-10 text-center text-sm text-muted">
                    Pick a run to see what went in and out of each step.
                  </p>
                )}
              </div>
            </SidePanel>
          )}
        </AnimatePresence>
      </div>

      <ConfirmDialog
        open={rollbackTo !== null}
        title={`Roll back to v${rollbackTo?.version ?? ''}?`}
        body="New webhook events will run this version straight away."
        confirmLabel="Roll back"
        onConfirm={() => handleRollback(rollbackTo!.id, rollbackTo!.version)}
        onClose={() => setRollbackTo(null)}
      />

      {/* Toast */}
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast.msg}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6 }}
              transition={SPRING}
              className="flex items-center gap-2.5 rounded-lg border border-line-strong bg-raised px-3.5 py-2.5 text-sm shadow-overlay"
            >
              <PulseDot tone={toast.type === 'success' ? 'live' : 'failed'} ping={false} />
              {toast.msg}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
