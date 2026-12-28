import Link from 'next/link';
import { FlowHero } from '@/components/dashboard/FlowHero';
import { HeaderLinks, StartButton } from '@/components/landing/AccountLinks';
import { RunTrace } from '@/components/landing/RunTrace';
import { ButtonLink } from '@/components/motion-primitives';
import { Mark } from '@/components/ui/Mark';
import { NodeGlyph } from '@/components/ui/Monogram';

const REPO = 'https://github.com/RohanVishwakarma001/Pipedream-lite';

const SERVICES = [
  { name: 'Stripe', starts: 'Payment succeeded, charge refunded', does: 'Look up a payment, create a refund' },
  { name: 'Shopify', starts: 'Order created, order cancelled', does: 'Tag an order, adjust stock' },
  { name: 'WhatsApp', starts: 'Not yet', does: 'Send an approved template message' },
  { name: 'Shippo', starts: 'Tracking update', does: 'Compare rates, buy a label' },
  { name: 'Slack', starts: 'Not yet', does: 'Post to a channel' },
];

const AFTER = [
  {
    title: 'Try it before it’s live',
    body: 'Paste a JSON payload and run the pipeline without deploying it. Steps light up on the canvas as they finish.',
  },
  {
    title: 'Go back a version',
    body: 'Every save is a new version. If today’s edit was a mistake, roll back to yesterday’s.',
  },
  {
    title: 'Read what happened',
    body: 'Each run keeps every step’s input, output, error and duration, so you can see where an order stopped.',
  },
  {
    title: 'Retry a shaky API',
    body: 'Set a timeout and a retry count on any HTTP request, for the days a courier’s server doesn’t answer.',
  },
  {
    title: 'Write code when you need it',
    body: 'Reshape data with a few lines of JavaScript, in the same editor as the rest of the flow.',
  },
];

const wrap = 'mx-auto w-full max-w-[1120px] px-5 sm:px-8';
const h2 = 'text-[30px] font-semibold leading-[1.12] sm:text-[38px]';
const delay = (i: number) => ({ '--i': i }) as React.CSSProperties;

export default function LandingPage() {
  return (
    <div className="min-h-dvh overflow-x-clip">
      <header className="sticky top-0 z-20 border-b border-line bg-canvas">
        <div className={`${wrap} flex h-14 items-center gap-2`}>
          <Link href="/" className="flex items-center gap-2.5 rounded text-sm font-semibold tracking-[-0.02em]">
            <Mark />
            <span className="max-[380px]:sr-only">Pipedream-lite</span>
          </Link>
          <span className="flex-1" />
          <ButtonLink href="/docs" variant="ghost">
            Docs
          </ButtonLink>
          <HeaderLinks />
        </div>
      </header>

      <main>
        <section className="relative">
          <div
            aria-hidden
            className="bg-hairline-grid absolute inset-0 [mask-image:linear-gradient(to_bottom,#000_60%,transparent)]"
          />
          <div className={`${wrap} relative pb-20 pt-16 sm:pt-24`}>
            <div className="grid items-end gap-x-12 gap-y-7 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
              <h1
                className="rise text-[44px] font-semibold leading-none tracking-[-0.03em] sm:text-[68px]"
              >
                Payment in.
                <br />
                Message sent.
                <br />
                Parcel booked.
              </h1>
              <div className="rise lg:pb-2" style={delay(1)}>
                <p className="max-w-[42ch] text-base leading-7 text-muted">
                  Draw what should happen after a webhook arrives, then deploy it. Pipedream-lite runs
                  the steps and keeps a record of each one.
                </p>
                <div className="mt-6">
                  <StartButton />
                </div>
              </div>
            </div>
            <div className="rise mx-auto mt-14 max-w-[880px] sm:mt-20" style={delay(3)}>
              <FlowHero />
            </div>
          </div>
        </section>

        <section className="border-t border-line py-20 sm:py-28">
          <div className={wrap}>
            <h2 className={h2}>Follow one order through</h2>
            <p className="mt-4 max-w-[60ch] text-base leading-7 text-muted">
              This is what a run looks like afterwards. Pick a step to see how it was set up and what it
              passed on.
            </p>
            <div className="mt-10">
              <RunTrace />
            </div>
          </div>
        </section>

        <section className="border-t border-line bg-well py-20 sm:py-28">
          <div className={`${wrap} grid gap-12 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)]`}>
            <div>
              <h2 className={h2}>If it has an API, it fits</h2>
              <p className="mt-4 max-w-[44ch] text-base leading-7 text-muted">
                Pipelines start from a webhook and call other services over HTTP, using your own API
                keys. These are common ones. The payment and delivery services in your country work the
                same way if they have an API. There are no one-click connectors yet.
              </p>
            </div>
            <table className="w-full text-left text-sm">
              <thead className="sr-only sm:not-sr-only">
                <tr className="text-xs text-faint sm:table-row">
                  <th scope="col" className="pb-3 font-normal">Service</th>
                  <th scope="col" className="pb-3 font-normal">Can start a pipeline</th>
                  <th scope="col" className="pb-3 font-normal">Can be a step</th>
                </tr>
              </thead>
              <tbody>
                {SERVICES.map((s) => (
                  <tr key={s.name} className="border-t border-line align-top max-sm:block max-sm:py-4">
                    <th scope="row" className="font-medium max-sm:block sm:py-4 sm:pr-6">
                      <span className="flex items-center gap-3">
                        <NodeGlyph type="http_request" hints={[s.name]} />
                        {s.name}
                      </span>
                    </th>
                    <td className="leading-6 text-muted max-sm:mt-2 max-sm:block max-sm:pl-10 sm:py-4 sm:pr-6">
                      <span className="text-faint sm:hidden">Starts: </span>
                      {s.starts}
                    </td>
                    <td className="leading-6 text-muted max-sm:block max-sm:pl-10 sm:py-4">
                      <span className="text-faint sm:hidden">Step: </span>
                      {s.does}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="border-t border-line py-20 sm:py-28">
          <div className={wrap}>
            <h2 className={`${h2} max-w-[18ch]`}>For the day after you deploy</h2>
            <dl className="mt-10">
              {AFTER.map((f) => (
                <div
                  key={f.title}
                  className="grid gap-x-12 gap-y-1.5 border-t border-line py-6 md:grid-cols-[minmax(0,4fr)_minmax(0,7fr)]"
                >
                  <dt className="text-[17px] font-medium tracking-[-0.015em]">{f.title}</dt>
                  <dd className="max-w-[62ch] text-[15px] leading-7 text-muted">{f.body}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="border-t border-line bg-well">
          <div className={`${wrap} flex flex-wrap items-center justify-between gap-x-12 gap-y-8 py-20`}>
            <h2 className={`${h2} max-w-[20ch]`}>Start with one webhook</h2>
            <StartButton />
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className={`${wrap} flex flex-wrap items-center gap-x-6 gap-y-2 py-6 text-xs text-faint`}>
          <span>Pipedream-lite is a personal project, not affiliated with Pipedream or the services named here.</span>
          <span className="flex-1" />
          <Link href="/docs" className="rounded transition-colors duration-150 ease-swift hover:text-fg">
            Documentation
          </Link>
          <a href={REPO} className="rounded transition-colors duration-150 ease-swift hover:text-fg">
            Source on GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}
