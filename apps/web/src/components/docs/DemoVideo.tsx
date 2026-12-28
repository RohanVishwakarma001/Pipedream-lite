'use client';

import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';

// Matches the captions in the recording. Update both together.
const CHAPTERS = [
  { at: 0, label: 'Name the pipeline', detail: 'Create a pipeline called “Paid order”.' },
  { at: 4.7, label: 'Add the steps', detail: 'Drag a webhook, a filter, an HTTP request and a Slack message onto the canvas.' },
  { at: 16.7, label: 'Connect them', detail: 'Draw lines from the webhook to the filter, and from the filter’s “true” side to the other two.' },
  { at: 22, label: 'Fill in the settings', detail: 'Let orders of $50 or more through, buy a shipping label, and write the Slack message.' },
  { at: 45.9, label: 'Test it', detail: 'Send a sample order. Each step turns green as it finishes.' },
  { at: 53.4, label: 'Deploy it', detail: 'Deploy, then copy the webhook URL.' },
  { at: 58.5, label: 'Take a live order', detail: 'A shop calls the webhook and the pipeline runs by itself.' },
  { at: 64.2, label: 'Read the history', detail: 'Open the run and see what the shipping step received and returned.' },
  { at: 75.8, label: 'See every pipeline', detail: 'The dashboard lists each pipeline with its latest result.' },
];

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function DemoVideo() {
  const video = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const current = CHAPTERS.reduce((found, c, i) => (time >= c.at ? i : found), 0);

  const jump = (at: number) => {
    const el = video.current;
    if (!el) return;
    el.currentTime = at;
    setTime(at);
    el.scrollIntoView({ block: 'nearest' }); // On a phone the list is longer than the screen.
    el.play().catch(() => {}); // The browser may refuse to play. The picture still moves to the chapter.
  };

  return (
    <figure>
      <div className="panel overflow-hidden">
        <video
          ref={video}
          controls
          muted
          playsInline
          preload="metadata"
          poster="/docs/demo-poster.webp"
          width={1440}
          height={900}
          aria-label="Demo: building, testing and deploying a pipeline for paid orders"
          aria-describedby="demo-steps"
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          className="block scroll-mt-20 aspect-[8/5] h-auto w-full bg-well"
        >
          <source src="/docs/demo.mp4" type="video/mp4" />
          <a href="/docs/demo.mp4">Download the demo video</a>
        </video>
      </div>
      <figcaption className="mt-3 text-xs leading-5 text-faint">
        1 min 22 s, no sound. Recorded in the real app with made-up orders. The replies from Slack and Shippo
        are simulated, so nothing was sent or bought.
      </figcaption>
      <ol id="demo-steps" className="mt-5 border-t border-line">
        {CHAPTERS.map((c, i) => (
          <li key={c.at} className="border-b border-line">
            <button
              type="button"
              onClick={() => jump(c.at)}
              aria-current={i === current ? 'step' : undefined}
              className="group grid w-full grid-cols-[3rem_minmax(0,1fr)] gap-x-2 rounded py-2.5 text-left text-sm sm:grid-cols-[3rem_11rem_minmax(0,1fr)]"
            >
              <span className={cn('data', i === current ? 'text-live-soft' : 'text-faint')}>{clock(c.at)}</span>
              <span className={cn('font-medium transition-colors duration-150 ease-swift', i === current ? 'text-fg' : 'text-muted group-hover:text-fg')}>
                {c.label}
              </span>
              <span className="text-muted max-sm:col-start-2">{c.detail}</span>
            </button>
          </li>
        ))}
      </ol>
    </figure>
  );
}
