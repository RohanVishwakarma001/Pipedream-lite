import type { Metadata } from 'next';
import Link from 'next/link';
import { HeaderLinks, StartButton } from '@/components/landing/AccountLinks';
import { Contents } from '@/components/docs/Contents';
import { DemoVideo } from '@/components/docs/DemoVideo';
import { B, Code, CodeBlock, H3, Section, Shot, SystemDiagram, Table } from '@/components/docs/parts';
import { Mark } from '@/components/ui/Mark';
import { NodeGlyph } from '@/components/ui/Monogram';
import editorRun from '../../../public/docs/editor-run.webp';
import guideMap from '../../../public/docs/guide-map.webp';
import runHistory from '../../../public/docs/run-history.webp';
import stepSettings from '../../../public/docs/step-settings.webp';
import versions from '../../../public/docs/versions.webp';

export const metadata: Metadata = {
  title: 'Documentation · Pipedream-lite',
  description: 'What Pipedream-lite is, what you can build with it, and how it works. With a demo video.',
};

const REPO = 'https://github.com/RohanVishwakarma001/Pipedream-lite';

const SECTIONS = [
  ['what', 'What it is'],
  ['demo', 'Watch the demo'],
  ['ideas', 'What you can build'],
  ['first', 'Build your first pipeline'],
  ['how', 'How it works'],
  ['steps', 'The steps'],
  ['data', 'Using data from earlier steps'],
  ['webhooks', 'Webhooks'],
  ['runs', 'Runs, versions and export'],
  ['guides', 'Codebase guides'],
  ['host', 'Run it yourself'],
  ['limits', 'Limits to know about'],
] as const;

const IDEAS = [
  { when: 'An order is paid', then: 'Buy a shipping label and tell the packing team in Slack.', uses: 'Filter, HTTP request, Slack' },
  { when: 'A payment fails', then: 'Post the order number and the reason to your payments channel.', uses: 'Slack' },
  { when: 'Someone fills in a form', then: 'Tidy the fields, then add the person to your CRM.', uses: 'Transform, HTTP request' },
  { when: 'A large order arrives', then: 'Ask a person to check it, and let smaller ones carry on.', uses: 'Filter, Slack, HTTP request' },
  { when: 'A build finishes', then: 'Wait a few seconds, call your health check, and share the result.', uses: 'Delay, HTTP request, Slack' },
  { when: 'A record changes in one system', then: 'Reshape it into the format another system expects, and send it there.', uses: 'Transform, HTTP request' },
];

const STEPS = [
  { type: 'webhook_trigger', name: 'Webhook trigger', does: 'Starts a run when a request arrives. Every pipeline begins here.', know: 'The method you pick is a label for now: any method starts a run.' },
  { type: 'http_request', name: 'HTTP request', does: 'Calls any API, with your own headers and body.', know: 'Retries only when there is no answer. A reply such as 404 or 500 counts as an answer, so check its status with a filter.' },
  { type: 'transform', name: 'Transform', does: 'Reshapes data with JavaScript or a JSON template.', know: 'Code gets 5 seconds, and can’t load packages or call other sites.' },
  { type: 'filter', name: 'Filter', does: 'Sends the run down the “true” or the “false” side.', know: 'It wraps what it received in “value”. See the next section.' },
  { type: 'delay', name: 'Delay', does: 'Waits before the next step.', know: 'Set in milliseconds. Keep it short, because the worker waits too.' },
  { type: 'slack_notify', name: 'Slack', does: 'Posts a message to a channel.', know: 'Needs an incoming webhook URL from Slack.' },
  { type: 'log', name: 'Log', does: 'Writes a value to the run’s record.', know: 'Handy for checking what a step received.' },
  { type: 'email', name: 'Email', does: 'Will send an email.', know: 'Doesn’t send yet. Until then, call your email service with an HTTP request.' },
];

const SAMPLE = `{
  "order_id": "ORD-88241",
  "amount": 84.5,
  "currency": "USD",
  "rate_id": "rate_7f3a",
  "customer": "Alex Morgan"
}`;

const wrap = 'mx-auto w-full max-w-[1120px] px-5 sm:px-8';
const link = 'rounded text-fg underline decoration-line-strong underline-offset-4 transition-colors duration-150 ease-swift hover:decoration-fg';

export default function DocsPage() {
  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-fg px-3 py-2 text-canvas focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-20 border-b border-line bg-canvas">
        <div className={`${wrap} flex h-14 items-center gap-2`}>
          <Link href="/" className="flex items-center gap-2.5 rounded text-sm font-semibold tracking-[-0.02em]">
            <Mark />
            <span className="max-[480px]:sr-only">Pipedream-lite</span>
          </Link>
          <span aria-hidden className="text-faint">/</span>
          <span className="text-sm text-muted">Docs</span>
          <span className="flex-1" />
          <HeaderLinks />
        </div>
      </header>

      <div className={`${wrap} grid gap-x-16 lg:grid-cols-[190px_minmax(0,1fr)]`}>
        <Contents sections={SECTIONS} />

        <main id="main" className="min-w-0 pb-16">
          <div className="pb-14 pt-14">
            <h1 className="text-[38px] font-semibold leading-[1.05] sm:text-[52px]">
              Turn a webhook into finished work
            </h1>
            <p className="mt-5 max-w-[62ch] text-base leading-7 text-muted">
              This page explains what Pipedream-lite is, what you can do with it, and how it works. If you’d
              rather see it first, <a href="#demo" className={link}>watch the demo</a>.
            </p>
            <details className="mt-7 border-y border-line py-3 text-sm lg:hidden">
              <summary className="cursor-pointer rounded font-medium">On this page</summary>
              <ul className="mt-2 pb-1">
                {SECTIONS.map(([id, label]) => (
                  <li key={id}>
                    <a href={`#${id}`} className="block rounded py-2 text-muted hover:text-fg">{label}</a>
                  </li>
                ))}
              </ul>
            </details>
          </div>

          <Section id="what" title="What it is">
            <p>
              Pipedream-lite is a visual builder for automations. You draw a <B>pipeline</B>: a set of steps
              that should happen, one after another, when something occurs in another app. Then you deploy it,
              and it runs by itself.
            </p>
            <p>
              Most online services can call a web address when something happens, such as a payment, a new order
              or a form entry. That call is a <B>webhook</B>. Pipedream-lite gives each pipeline its own
              address, takes the call, and does the rest: checks it, reshapes it, calls other services and
              messages your team. It keeps a record of every step, so you can see what happened to any order.
            </p>
            <p>
              It suits small teams, online shops and developers who want to connect services without writing and
              hosting a new script each time. You don’t need to code for simple pipelines. Filters use one line of
              JavaScript, and there’s room for more when you need it.
            </p>
            <Shot
              src={editorRun}
              eager
              alt="The pipeline editor after a successful run: a webhook leads to a filter, which leads to a Shippo label and a Slack message"
            >
              The editor after a run. Each step shows its result, the other service’s answer and how long it took.
            </Shot>
          </Section>

          <Section id="demo" title="Watch the demo">
            <p>
              The video builds one pipeline from nothing: when an order of $50 or more is paid, buy a shipping
              label and tell the team. Pick a line below it to jump to that part.
            </p>
            <DemoVideo />
          </Section>

          <Section id="ideas" title="What you can build">
            <p>
              If a service can send a webhook, it can start a pipeline. If it has an HTTP API, it can be a step.
              Some examples:
            </p>
            <Table
              head={['When', 'The pipeline can', 'Steps it uses']}
              rows={IDEAS.map((i) => ({ key: i.when, cells: [i.when, i.then, <span key="u" className="text-faint">{i.uses}</span>] }))}
            />
          </Section>

          <Section id="first" title="Build your first pipeline">
            <p>This is the pipeline from the demo.</p>
            <H3>1. Create it and add the steps</H3>
            <p>
              <Link href="/signup" className={link}>Create an account</Link>, choose <B>New pipeline</B> and give it a name. In the
              editor, drag in a webhook trigger, a filter, an HTTP request and a Slack step. Drag from the dot
              under one step to the dot above the next to connect them. A filter has two dots: green for true, red
              for false.
            </p>
            <H3>2. Fill in the settings</H3>
            <p>
              Click a step to open its settings. The filter needs one line that returns true or false. For the HTTP
              request, set the method, the URL, your API key as a header, and the body to send.
            </p>
            <CodeBlock label="Filter condition">{'return input.body.amount >= 50;'}</CodeBlock>
            <CodeBlock label="HTTP request body">{`{
  "rate": "{{input.value.body.rate_id}}",
  "metadata": "{{input.value.body.order_id}}"
}`}</CodeBlock>
            <Shot
              src={stepSettings}
              alt="Settings for the filter step, with its condition written in the code box"
            >
              A filter’s settings. The panel also lists the values you can use.
            </Shot>
            <H3>3. Test it</H3>
            <p>
              Save, open <B>Test</B>, paste a sample order and choose <B>Run test</B>. The pipeline doesn’t have to
              be deployed. A test is a real run, though: it will call the services and send the messages.
            </p>
            <CodeBlock label="Sample order">{SAMPLE}</CodeBlock>
            <H3>4. Deploy it</H3>
            <p>
              Choose <B>Deploy</B>, then <B>Webhook URL</B> to copy the address. Paste it into your shop or payment
              service wherever it asks for a webhook. To try it yourself, send a request:
            </p>
            <CodeBlock label="Terminal command">{`curl -X POST https://your-site.com/webhook/YOUR_KEY \\
  -H "Content-Type: application/json" \\
  -d '{"order_id":"ORD-88241","amount":84.5,"rate_id":"rate_7f3a"}'`}</CodeBlock>
          </Section>

          <Section id="how" title="How it works">
            <p>
              The part that receives requests is separate from the part that does the work. That way the sender
              gets an answer quickly, even when a pipeline is slow.
            </p>
            <SystemDiagram />
            <ol className="list-decimal space-y-3 pl-5 marker:text-faint">
              <li><B>A request arrives.</B> The API finds the pipeline from the key in the address and checks the request limit.</li>
              <li><B>The run is saved.</B> It goes into PostgreSQL with everything that was sent, and a job goes into a Redis queue. The sender gets the run’s ID back.</li>
              <li><B>A worker picks it up.</B> It puts the steps in order by following the lines you drew, then runs them one at a time.</li>
              <li><B>Each step passes its result on.</B> The next step receives it as <Code>input</Code>. A filter closes one side, and the steps on that side are skipped.</li>
              <li><B>You see it happen.</B> The open editor gets each result over a live connection. The input, output, error and duration of each step are saved for later.</li>
            </ol>
            <p>
              The website is built with Next.js and React Flow. The API uses Express, Prisma and BullMQ. Everything is
              TypeScript, and the <a href={REPO} className={link}>source is on GitHub</a>.
            </p>
          </Section>

          <Section id="steps" title="The steps">
            <Table
              head={['Step', 'What it does', 'Good to know']}
              rows={STEPS.map((s) => ({
                key: s.type,
                cells: [
                  <span key="n" className="flex items-center gap-3 sm:w-40"><NodeGlyph type={s.type} />{s.name}</span>,
                  s.does,
                  s.know,
                ],
              }))}
            />
          </Section>

          <Section id="data" title="Using data from earlier steps">
            <p>
              A step can use anything the step before it returned. In text boxes, put the path in double curly
              brackets. In code, read <Code>input</Code> directly.
            </p>
            <Table
              head={['Write', 'To get']}
              rows={[
                { key: 'b', cells: [<Code key="c">{'{{input.body.order_id}}'}</Code>, 'A field from the request, in a step right after the webhook.'] },
                { key: 'h', cells: [<Code key="c">{'{{input.headers.user-agent}}'}</Code>, 'A header from the request.'] },
                { key: 'v', cells: [<Code key="c">{'{{input.value.body.order_id}}'}</Code>, 'The same field, in a step right after a filter.'] },
                { key: 'r', cells: [<Code key="c">{'{{input.body.id}}'}</Code>, 'After an HTTP request: a field from the other service’s answer. Its status is in input.status.'] },
              ]}
            />
            <p>
              <B>Watch for two things.</B> A step sees only the result of the step before it, so if two steps both need the
              original order, connect both to the same earlier step, as in the demo. And a path that doesn’t
              exist becomes empty text instead of an error, so check for typing mistakes with a test run.
            </p>
            <H3>Reshaping data with code</H3>
            <p>A transform step takes <Code>input</Code> and returns whatever the next step should receive:</p>
            <CodeBlock label="Transform code">{`const { customer, amount, currency } = input.body;
return {
  text: customer + ' paid ' + amount.toFixed(2) + ' ' + currency,
  isLarge: amount >= 500
};`}</CodeBlock>
          </Section>

          <Section id="webhooks" title="Webhooks">
            <p>
              Each pipeline has its own address, ending in a private key. Anyone who has the address can start a
              run, so treat it like a password. The sender’s signature isn’t checked yet.
            </p>
            <Table
              head={['Answer', 'What it means']}
              rows={[
                ['200', 'Accepted. The answer includes the run’s ID. The steps run afterwards.'],
                ['400', 'The pipeline isn’t deployed.'],
                ['404', 'No pipeline has this key.'],
                ['409', 'A request with the same Idempotency-Key is still being handled.'],
                ['429', 'Too many requests. The normal limit is 300 a minute for each address.'],
                ['503', 'The queue is unavailable. Try again after the time in Retry-After.'],
              ].map(([code, meaning]) => ({ key: code, cells: [<span key="c" className="data">{code}</span>, meaning] }))}
            />
            <H3>Avoiding double runs</H3>
            <p>
              Services often send the same webhook again if they don’t hear back. If the sender can add an{' '}
              <Code>Idempotency-Key</Code> header, requests with the same key within 24 hours return the first run
              instead of starting another.
            </p>
          </Section>

          <Section id="runs" title="Runs, versions and export">
            <H3>Find out what happened</H3>
            <p>
              <B>Logs</B> shows the latest runs, and <B>See all</B> opens the full history. Pick a run to see what each step
              received, what it returned and how long it took. The history keeps the whole request, including its
              headers.
            </p>
            <Shot src={runHistory} alt="Run history with the Shippo step open, showing its input and output">
              One step of a past run. The other service’s answer is under Output.
            </Shot>
            <H3>Go back to an earlier version</H3>
            <p>
              Every save makes a new version. The live version doesn’t change until you deploy, so you can edit
              safely. If a change was a mistake, open <B>Versions</B> and roll back.
            </p>
            <Shot src={versions} alt="The versions panel, with version 2 active and a button to roll back to version 1">
              The version that’s live, and earlier ones you can return to.
            </Shot>
            <H3>Take it with you</H3>
            <p>
              The download button saves a pipeline as a Node.js script. Treat it as a starting point: it runs
              both sides of a filter, leaves out Slack and custom headers, and contains your settings, so don’t share it if they
              hold keys.
            </p>
          </Section>

          <Section id="guides" title="Codebase guides">
            <p>
              The app has a second tool, for understanding code. Paste a link to a public GitHub repository and it
              makes a guide: a map of how the parts use each other, its pages and endpoints, the data it stores,
              how to run it, and its recent activity.
            </p>
            <p>
              If the server has a Claude API key, the guide also explains the project in plain language, draws a
              flow chart and suggests what to read first. Files that usually hold secrets are never read.
            </p>
            <Shot src={guideMap} alt="A code map for this project, with arrows between its folders and the services it uses">
              The code map for Pipedream-lite itself, made without AI.
            </Shot>
          </Section>

          <Section id="host" title="Run it yourself">
            <p>
              You need Node.js 24.7 or later (24.x), pnpm 12, and Docker for PostgreSQL and Redis.
            </p>
            <CodeBlock label="Setup commands">{`git clone ${REPO}.git
cd Pipedream-lite
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.local.example apps/web/.env.local
pnpm infra:up

# Put a value in BETTER_AUTH_SECRET in apps/api/.env first. The file says how.
pnpm --filter @app/api prisma:push
pnpm dev`}</CodeBlock>
            <p>
              Then open <Code>http://localhost:3000</Code>. The{' '}
              <a href={`${REPO}#readme`} className={link}>README</a> covers every setting and the API.
            </p>
          </Section>

          <Section id="limits" title="Limits to know about">
            <ul className="list-disc space-y-3 pl-5 marker:text-faint">
              <li><B>Share a server only with people you trust.</B> Pipelines are private to each account, but the JavaScript in them runs on the server, and the sandbox isn’t strong enough to stop an attacker. Turn off sign-ups once you have your account.</li>
              <li><B>API keys are stored as you typed them.</B> Keys in a step’s settings aren’t encrypted yet, so use ones with few permissions.</li>
              <li><B>A failed step ends the run.</B> The steps after it don’t run, and you can’t resume from the middle.</li>
              <li><B>Only webhooks can start a pipeline.</B> There is no timer or schedule yet.</li>
              <li><B>There are no one-click connections.</B> You connect services with their webhooks, their API and your own key.</li>
            </ul>
            <p>
              A sturdier engine is being built in the same repository, with encrypted keys and safe retries. The{' '}
              <a href={`${REPO}/blob/main/docs/BLUEPRINT.md`} className={link}>blueprint</a> shows the plan and how far it has got.
            </p>
            <div className="pt-4"><StartButton /></div>
          </Section>
        </main>
      </div>
    </div>
  );
}
