'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button, Kbd, Magnetic, SlidingPill, Stagger, StaggerItem } from '@/components/motion-primitives';
import { NodeGlyph } from '@/components/ui/Monogram';

const EXAMPLES = [
  {
    name: 'Stripe payment → WhatsApp confirmation',
    description:
      'When payment_intent.succeeded arrives, send the order_confirmed template to the customer on WhatsApp.',
    tags: 'stripe, whatsapp, orders',
  },
  {
    name: 'Shopify order → Shippo label',
    description: 'Buy a shipping label for each paid order under $200, and post larger ones to Slack to check by hand.',
    tags: 'shopify, shippo, shipping',
  },
  {
    name: 'Failed payment → Slack alert',
    description: 'Post payment_intent.payment_failed events to the payments channel with the order ID and error reason.',
    tags: 'slack, payments, alerts',
  },
];

const labelCls = 'mb-1.5 block text-sm font-medium';

export default function NewPipelinePage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setLoading(true);
    setError('');

    try {
      const pipeline = await api.pipelines.create({
        name: name.trim(),
        description: description.trim() || undefined,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        nodes: [],
        edges: [],
      });
      router.push(`/pipelines/${pipeline.id}`);
    } catch (err: any) {
      setError(err.message || 'Failed to create pipeline');
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-[calc(100dvh-3rem)]">
      <div
        aria-hidden
        className="bg-hairline-grid pointer-events-none absolute inset-0 [mask-image:linear-gradient(to_bottom,#000,transparent_70%)]"
      />
      <Stagger className="relative mx-auto grid max-w-[960px] gap-x-16 gap-y-12 px-4 py-10 sm:px-6 sm:py-14 md:grid-cols-[minmax(0,1fr)_300px]">
        <StaggerItem>
          <Link
            href="/pipelines"
            className="inline-flex items-center gap-1.5 rounded text-sm text-muted transition-colors duration-150 ease-swift hover:text-fg"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All pipelines
          </Link>
          <h1 className="mt-6 text-[34px] font-semibold leading-tight tracking-[-0.03em]">
            New pipeline
          </h1>
          <p className="mt-2 text-[15px] text-muted">Name it now. You’ll add the steps in the editor.</p>

          <form onSubmit={handleCreate} className="mt-8 space-y-5">
            <div>
              <label htmlFor="name" className={labelCls}>
                Name
              </label>
              <input
                id="name"
                autoFocus
                required
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Stripe payment → WhatsApp confirmation"
                className="field h-10"
              />
            </div>

            <div>
              <label htmlFor="description" className={labelCls}>
                Description <span className="font-normal text-faint">(optional)</span>
              </label>
              <textarea
                id="description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What should happen, and when?"
                rows={3}
                className="field resize-none"
              />
            </div>

            <div>
              <label htmlFor="tags" className={labelCls}>
                Tags <span className="font-normal text-faint">(optional, comma-separated)</span>
              </label>
              <input
                id="tags"
                type="text"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="stripe, whatsapp, orders"
                className="field h-10"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-failed/30 bg-failed/10 px-3 py-2.5 text-sm text-failed-soft"
              >
                {error}
              </div>
            )}

            <Magnetic>
              <Button type="submit" variant="primary" size="md" disabled={!name.trim() || loading}>
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {loading ? 'Creating…' : 'Create pipeline'}
                {!loading && <Kbd className="border-black/15 bg-black/[0.06] text-canvas/70">⏎</Kbd>}
              </Button>
            </Magnetic>
          </form>
        </StaggerItem>

        <StaggerItem className="md:pt-[52px]">
          <h2 className="text-sm font-medium tracking-normal">Fill in from an example</h2>
          <p className="mt-1 text-xs text-faint">Copies the text only. No steps are added.</p>
          <div className="mt-4 divide-y divide-line border-y border-line">
            {EXAMPLES.map((ex) => {
              const active = name === ex.name;
              return (
                <button
                  key={ex.name}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setName(ex.name);
                    setDescription(ex.description);
                    setTags(ex.tags);
                  }}
                  className={cn(
                    'relative flex w-full items-center gap-3 px-2 py-3 text-left text-sm transition-colors duration-150 ease-swift',
                    active ? 'text-fg' : 'text-muted hover:text-fg'
                  )}
                >
                  {active && <SlidingPill id="example" className="inset-y-1" />}
                  <NodeGlyph type="webhook_trigger" hints={[ex.name]} className="relative" />
                  <span className="relative">{ex.name}</span>
                </button>
              );
            })}
          </div>
        </StaggerItem>
      </Stagger>
    </div>
  );
}
