'use client';

import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { EASE } from '@/lib/motion';
import { SampleTag, StatusBadge } from '@/components/ui/StatusBadge';
import { JsonViewer } from '@/components/ui/JsonViewer';
import { NodeGlyph } from '@/components/ui/Monogram';
import { SlidingPill } from '@/components/motion-primitives';

// Shaped like the engine's real output for each step type. The order itself is made up.
const STEPS = [
  {
    id: 'stripe',
    type: 'webhook_trigger',
    name: 'Stripe webhook',
    took: '2ms',
    setup: 'POST /webhook/cm5x1k9v20001',
    note: 'Stripe calls your pipeline’s URL. The whole request becomes the input for the next step.',
    output: {
      method: 'POST',
      body: {
        type: 'payment_intent.succeeded',
        data: {
          object: { amount: 8450, currency: 'usd', metadata: { order: 'ORD-88241' } },
        },
      },
    },
  },
  {
    id: 'filter',
    type: 'filter',
    name: 'Is it $50 or more?',
    took: '4ms',
    setup: 'return input.body.data.object.amount >= 5000;',
    note: 'Stripe counts in cents, so $50 is 5000. Orders that fail the check take the other branch.',
    output: { passed: true, value: { method: 'POST', body: { type: 'payment_intent.succeeded' } }, _branch: 'true' },
  },
  {
    id: 'whatsapp',
    type: 'http_request',
    name: 'WhatsApp message',
    took: '118ms',
    setup: 'POST graph.facebook.com/…/messages',
    note: 'An HTTP request with your own token, sending your approved template order_confirmed.',
    output: { status: 200, ok: true, body: { messaging_product: 'whatsapp', messages: 1 } },
  },
  {
    id: 'shippo',
    type: 'http_request',
    name: 'Shippo label',
    took: '342ms',
    setup: 'POST api.goshippo.com/transactions',
    note: 'Uses the same payment as the message. Placeholders like {{input.value.body.type}} pull fields into the request.',
    output: { status: 201, ok: true, body: { status: 'SUCCESS', metadata: 'ORD-88241' } },
  },
];

export function RunTrace() {
  const [at, setAt] = useState(0);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const step = STEPS[at];

  const onKeyDown = (e: React.KeyboardEvent) => {
    const to = {
      ArrowDown: (at + 1) % STEPS.length,
      ArrowUp: (at + STEPS.length - 1) % STEPS.length,
      Home: 0,
      End: STEPS.length - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setAt(to);
    tabs.current[to]?.focus();
  };

  return (
    <div className="panel overflow-hidden">
      <div className="flex h-11 items-center gap-2.5 border-b border-line px-4">
        <span className="truncate text-sm font-medium">Order paid</span>
        <StatusBadge status="SUCCESS" />
        <span className="flex-1" />
        <span className="data hidden text-xs text-faint sm:inline">466ms</span>
        <SampleTag />
      </div>

      <div className="grid md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div
          role="tablist"
          aria-label="Steps in this run"
          aria-orientation="vertical"
          onKeyDown={onKeyDown}
          className="border-b border-line p-2 md:border-b-0 md:border-r"
        >
          {STEPS.map((s, i) => (
            <button
              key={s.id}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`trace-tab-${s.id}`}
              aria-selected={i === at}
              aria-controls="trace-panel"
              tabIndex={i === at ? 0 : -1}
              onClick={() => setAt(i)}
              className={cn(
                'relative flex w-full items-center gap-3 rounded-md px-2.5 py-2.5 text-left text-sm transition-colors duration-150 ease-swift',
                i === at ? 'text-fg' : 'text-muted hover:text-fg'
              )}
            >
              {i === at && <SlidingPill id="trace-step" />}
              <NodeGlyph type={s.type} hints={[s.name]} className="relative" />
              <span className="relative min-w-0 flex-1 truncate">{s.name}</span>
              <span className="data relative text-xs text-faint">{s.took}</span>
            </button>
          ))}
        </div>

        <div
          role="tabpanel"
          id="trace-panel"
          aria-labelledby={`trace-tab-${step.id}`}
          className="min-w-0 bg-well p-5 md:min-h-[300px]"
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: EASE }}
            >
              <code className="data block break-words text-xs text-fg">{step.setup}</code>
              <p className="mt-2 max-w-[56ch] text-sm leading-6 text-muted">{step.note}</p>
              <div className="mt-4 border-t border-line pt-4 font-mono text-xs leading-5">
                <JsonViewer data={step.output} />
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
