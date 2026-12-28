import Link from 'next/link';
import { FlowHero } from '@/components/dashboard/FlowHero';
import { Mark } from '@/components/ui/Mark';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col px-5 py-5 sm:px-8">
        <Link href="/" className="inline-flex items-center gap-2.5 self-start rounded text-sm font-semibold tracking-[-0.02em]">
          <Mark />
          Pipedream-lite
        </Link>
        <main className="rise mx-auto flex w-full max-w-[360px] flex-1 flex-col justify-center py-12">
          {children}
        </main>
      </div>
      <aside className="bg-hairline-grid hidden items-center justify-center border-l border-line bg-well p-12 lg:flex">
        <div className="w-full max-w-[420px]">
          <FlowHero narrow />
        </div>
      </aside>
    </div>
  );
}
