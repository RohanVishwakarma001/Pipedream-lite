'use client';

import { useState, useEffect, useCallback } from 'react';
import dynamic from 'next/dynamic';
import type { BeforeMount } from '@monaco-editor/react';
import { X, Trash2, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/motion-primitives';
import { NodeGlyph } from '@/components/ui/Monogram';
import type { PipelineNode, NodeConfig } from '@/types';

const MonacoEditor = dynamic(() => import('@monaco-editor/react'), { ssr: false });

interface Props {
  node: PipelineNode | null;
  onClose: () => void;
  onUpdate: (nodeId: string, updates: Partial<PipelineNode>) => void;
  onDelete: (nodeId: string) => void;
}

/** Wraps one control in its label. Pass `group` for the code editor, which isn't a native control. */
function Field({
  label,
  group,
  children,
}: {
  label: string;
  group?: boolean;
  children: React.ReactNode;
}) {
  const Tag = group ? 'div' : 'label';
  return (
    <Tag className="block" {...(group ? { role: 'group', 'aria-label': label } : {})}>
      <span className="mb-1.5 block text-xs font-medium text-muted">{label}</span>
      {children}
    </Tag>
  );
}

function Input({
  value,
  onChange,
  onBlur,
  placeholder,
  type = 'text',
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  type?: string;
  className?: string;
}) {
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      placeholder={placeholder}
      className={cn('field', type === 'number' && 'data', className)}
    />
  );
}

function Select({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="field appearance-none pr-8"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} className="bg-surface">
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-faint pointer-events-none" />
    </div>
  );
}

const defineTheme: BeforeMount = (monaco) => {
  monaco.editor.defineTheme('pipeline-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#0C0C0E',
      'editorLineNumber.foreground': '#52525B',
      'editorWidget.background': '#18181B',
    },
  });
};

function CodeEditor({
  value,
  onChange,
  language = 'javascript',
  height = 200,
}: {
  value: string;
  onChange: (v: string) => void;
  language?: string;
  height?: number;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-well transition-colors duration-150 ease-swift focus-within:border-fg/45">
      <MonacoEditor
        height={height}
        language={language}
        value={value}
        onChange={(v) => onChange(v || '')}
        beforeMount={defineTheme}
        theme="pipeline-dark"
        options={{
          minimap: { enabled: false },
          fontSize: 12,
          lineNumbersMinChars: 3,
          renderLineHighlight: 'none',
          overviewRulerLanes: 0,
          lineNumbers: 'on',
          scrollBeyondLastLine: false,
          wordWrap: 'on',
          tabSize: 2,
          automaticLayout: true,
          suggestOnTriggerCharacters: true,
          padding: { top: 8, bottom: 8 },
        }}
      />
    </div>
  );
}

/** One "Name: value" per line. Keeps its own text, so half-typed lines aren't lost. */
function HeadersInput({
  value,
  onChange,
}: {
  value?: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
}) {
  const [text, setText] = useState(() =>
    Object.entries(value ?? {})
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n')
  );
  return (
    <textarea
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const headers: Record<string, string> = {};
        for (const line of e.target.value.split('\n')) {
          const at = line.indexOf(':');
          const name = line.slice(0, at).trim();
          if (at > 0 && name) headers[name] = line.slice(at + 1).trim();
        }
        onChange(headers);
      }}
      placeholder="Authorization: Bearer your-token"
      rows={2}
      spellCheck={false}
      className="field resize-none font-mono text-xs"
    />
  );
}

const HTTP_METHODS = [
  { value: 'GET', label: 'GET' },
  { value: 'POST', label: 'POST' },
  { value: 'PUT', label: 'PUT' },
  { value: 'PATCH', label: 'PATCH' },
  { value: 'DELETE', label: 'DELETE' },
];

const LOG_LEVELS = [
  { value: 'info', label: 'Info' },
  { value: 'warn', label: 'Warning' },
  { value: 'error', label: 'Error' },
];

export function NodeConfigPanel({ node, onClose, onUpdate, onDelete }: Props) {
  const [cfg, setCfg] = useState<NodeConfig>({});
  const [name, setName] = useState('');

  useEffect(() => {
    if (node) {
      setCfg({ ...node.config });
      setName(node.name);
    }
  }, [node?.id]);

  const update = useCallback(
    (key: keyof NodeConfig, value: unknown) => {
      if (!node) return;
      const next = { ...cfg, [key]: value };
      setCfg(next);
      onUpdate(node.id, { config: next });
    },
    [node, cfg, onUpdate]
  );

  const handleNameBlur = () => {
    if (!node) return;
    onUpdate(node.id, { name });
  };

  if (!node) return null;

  // `nokey` stops React Flow taking keys typed here. It misses the code editor, and swallowed its spaces.
  return (
    <aside
      aria-label={`Configure ${node.name}`}
      className="nokey absolute inset-y-0 right-0 z-20 flex w-full flex-col border-l border-line bg-surface sm:w-80 lg:relative lg:flex-shrink-0"
    >
      {/* Header */}
      <div className="flex h-12 flex-shrink-0 items-center gap-2.5 border-b border-line px-4">
        <NodeGlyph type={node.type} hints={[node.name, cfg.url]} className="h-6 w-6" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium tracking-normal">{node.name}</h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Delete step"
          title="Delete step"
          onClick={() => { onDelete(node.id); onClose(); }}
          className="hover:bg-failed/10 hover:text-failed-soft"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close step settings"
          onClick={onClose}
          className="-mr-2"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Config fields */}
      <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
        {/* Name */}
        <Field label="Step name">
          <Input
            value={name}
            onChange={setName}
            onBlur={handleNameBlur}
            placeholder="Send order confirmation"
          />
        </Field>

        {/* Type-specific config */}
        {node.type === 'webhook_trigger' && (
          <Field label="Accept method">
            <Select
              value={cfg.method || 'ANY'}
              onChange={(v) => update('method', v)}
              options={[
                { value: 'ANY', label: 'Any method' },
                ...HTTP_METHODS,
              ]}
            />
          </Field>
        )}

        {node.type === 'http_request' && (
          <>
            <Field label="Method">
              <Select
                value={cfg.httpMethod || 'GET'}
                onChange={(v) => update('httpMethod', v)}
                options={HTTP_METHODS}
              />
            </Field>
            <Field label="URL">
              <Input
                value={cfg.url || ''}
                onChange={(v) => update('url', v)}
                placeholder="https://api.goshippo.com/transactions"
              />
            </Field>
            <Field label="Headers, one per line">
              <HeadersInput
                key={node.id}
                value={node.config.headers}
                onChange={(v) => update('headers', v)}
              />
            </Field>
            <Field label="Request body (JSON)">
              <textarea
                value={cfg.body || ''}
                onChange={(e) => update('body', e.target.value)}
                placeholder={'{\n  "key": "{{input.body.value}}"\n}'}
                rows={4}
                className="field resize-none font-mono text-xs"
              />
            </Field>
            <Field label="Timeout (ms)">
              <Input
                type="number"
                value={String(cfg.timeout || 10000)}
                onChange={(v) => update('timeout', parseInt(v))}
                placeholder="10000"
              />
            </Field>
            <Field label="Retries">
              <Input
                type="number"
                value={String(cfg.retries || 0)}
                onChange={(v) => update('retries', parseInt(v))}
                placeholder="0"
              />
            </Field>
          </>
        )}

        {node.type === 'transform' && (
          <>
            <Field label="Mode">
              <Select
                value={cfg.mode || 'js'}
                onChange={(v) => update('mode', v)}
                options={[
                  { value: 'js', label: 'JavaScript' },
                  { value: 'template', label: 'JSON template' },
                ]}
              />
            </Field>
            {cfg.mode === 'template' ? (
              <Field group label="JSON template. Use {{input.field}} for values.">
                <CodeEditor
                  value={cfg.template || '{\n  "field": "{{input.body.field}}"\n}'}
                  onChange={(v) => update('template', v)}
                  language="json"
                />
              </Field>
            ) : (
              <Field group label="JavaScript. Read `input`, return a value.">
                <CodeEditor
                  value={cfg.code || 'return input;'}
                  onChange={(v) => update('code', v)}
                  language="javascript"
                />
              </Field>
            )}
          </>
        )}

        {node.type === 'filter' && (
          <>
            <Field group label="Condition. Return true or false.">
              <CodeEditor
                value={cfg.condition || 'return input.body !== undefined;'}
                onChange={(v) => update('condition', v)}
                language="javascript"
                height={150}
              />
            </Field>
            <dl className="space-y-1.5 text-xs">
              <div className="flex items-center gap-2">
                <span aria-hidden className="h-2 w-2 rounded-full border-[1.5px] border-live" />
                <dt className="data text-live-soft">true</dt>
                <dd className="text-faint">continues from the left handle</dd>
              </div>
              <div className="flex items-center gap-2">
                <span aria-hidden className="h-2 w-2 rounded-full border-[1.5px] border-failed" />
                <dt className="data text-failed-soft">false</dt>
                <dd className="text-faint">continues from the right handle</dd>
              </div>
            </dl>
          </>
        )}

        {node.type === 'delay' && (
          <Field label="Delay (milliseconds)">
            <Input
              type="number"
              value={String(cfg.delayMs || 1000)}
              onChange={(v) => update('delayMs', parseInt(v))}
              placeholder="1000"
            />
            <div className="data mt-1.5 text-xs text-faint">
              = {((cfg.delayMs || 1000) / 1000).toFixed(2)}s
            </div>
          </Field>
        )}

        {node.type === 'slack_notify' && (
          <>
            <Field label="Slack webhook URL">
              <Input
                value={cfg.webhookUrl || ''}
                onChange={(v) => update('webhookUrl', v)}
                placeholder="https://hooks.slack.com/services/..."
              />
            </Field>
            <Field label="Message. Use {{input.field}} for values.">
              <textarea
                value={cfg.slackMessage || ''}
                onChange={(e) => update('slackMessage', e.target.value)}
                placeholder="Payment failed for {{input.body.order_id}}"
                rows={3}
                className="field resize-none"
              />
            </Field>
          </>
        )}

        {node.type === 'log' && (
          <>
            <Field label="Log level">
              <Select
                value={cfg.level || 'info'}
                onChange={(v) => update('level', v)}
                options={LOG_LEVELS}
              />
            </Field>
            <Field label="Message. Use {{input.field}} for values.">
              <Input
                value={cfg.message || ''}
                onChange={(v) => update('message', v)}
                placeholder="{{input}}"
              />
            </Field>
          </>
        )}

        {node.type === 'email' && (
          <>
            <Field label="To">
              <Input
                value={cfg.to || ''}
                onChange={(v) => update('to', v)}
                placeholder="ops@yourstore.com"
              />
            </Field>
            <Field label="Subject">
              <Input
                value={cfg.subject || ''}
                onChange={(v) => update('subject', v)}
                placeholder="Order {{input.body.order_id}} confirmed"
              />
            </Field>
            <Field label="Body">
              <textarea
                value={cfg.emailBody || ''}
                onChange={(e) => update('emailBody', e.target.value)}
                rows={4}
                className="field resize-none"
              />
            </Field>
          </>
        )}

        {/* Variable hint */}
        <div className="border-t border-line pt-4">
          <div className="mb-2 text-xs font-medium text-muted">Values you can use</div>
          <dl className="space-y-2 text-xs">
            {[
              ['{{input}}', 'everything the last step returned'],
              ['{{input.body.field}}', 'one field from the body'],
              ['{{input.headers.x-token}}', 'a request header'],
            ].map(([code, meaning]) => (
              <div key={code}>
                <dt className="font-mono text-2xs text-fg">{code}</dt>
                <dd className="text-faint">{meaning}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </aside>
  );
}
