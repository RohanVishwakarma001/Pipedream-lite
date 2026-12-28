import { cn } from '@/lib/utils';

interface FlowNode {
  x: number;
  y: number;
  w: number;
  mono: string;
  tint: string;
  title: string;
  sub: string;
  ring: 1 | 2 | 3;
  result?: [status: string, latency: string];
}

interface Flow {
  viewBox: string;
  nodes: FlowNode[];
  edges: Array<{ d: string; step: 1 | 2 }>;
}

const H = 60;

const razorpay = { mono: 'Rz', tint: '#5AA9FF', title: 'Razorpay Webhook', sub: 'payment.captured', ring: 1 } as const;
const filter = { mono: 'If', tint: '#6EE7B7', title: 'Condition Filter', sub: 'amount >= ₹999', ring: 2 } as const;
const whatsapp = {
  mono: 'Wa', tint: '#25D366', title: 'WhatsApp API', sub: 'order_confirmed_hi', ring: 3,
  result: ['200 OK', '118ms'] as [string, string],
} as const;
const shiprocket = {
  mono: 'Sr', tint: '#F4F4F5', title: 'Shiprocket AWB', sub: 'ORD-88241', ring: 3,
  result: ['201 Created', '342ms'] as [string, string],
} as const;

const WIDE: Flow = {
  viewBox: '-2 -2 684 292',
  nodes: [
    { ...razorpay, x: 0, y: 58, w: 186 },
    { ...filter, x: 246, y: 112, w: 176 },
    { ...whatsapp, x: 490, y: 14, w: 190 },
    { ...shiprocket, x: 490, y: 190, w: 190 },
  ],
  edges: [
    { d: 'M186 88 C222 88 210 142 246 142', step: 1 },
    { d: 'M422 142 C466 142 446 44 490 44', step: 2 },
    { d: 'M422 142 C466 142 446 220 490 220', step: 2 },
  ],
};

const NARROW: Flow = {
  viewBox: '-2 -2 344 342',
  nodes: [
    { ...razorpay, x: 0, y: 0, w: 186 },
    { ...filter, x: 82, y: 112, w: 176 },
    { ...whatsapp, x: 0, y: 236, w: 166, sub: 'order_conf_hi' },
    { ...shiprocket, x: 174, y: 236, w: 166 },
  ],
  edges: [
    { d: 'M93 60 C93 90 170 82 170 112', step: 1 },
    { d: 'M170 172 C170 210 83 198 83 236', step: 2 },
    { d: 'M170 172 C170 210 257 198 257 236', step: 2 },
  ],
};

function Diagram({ flow, className }: { flow: Flow; className?: string }) {
  return (
    <svg
      viewBox={flow.viewBox}
      className={cn('h-auto w-full', className)}
      role="img"
      aria-label="Example flow: a Razorpay webhook passes a condition filter, then sends a WhatsApp message and books a Shiprocket shipment."
    >
      {flow.edges.map((e) => (
        <g key={e.d}>
          <path d={e.d} fill="none" stroke="#fff" strokeOpacity={0.16} strokeWidth={1.5} />
          <path d={e.d} pathLength={1} className={`packet packet-glow hero-packet-${e.step}`} />
          <path d={e.d} pathLength={1} className={`packet packet-core hero-packet-${e.step}`} />
        </g>
      ))}
      {flow.nodes.map((n) => (
        <g key={n.title} transform={`translate(${n.x} ${n.y})`}>
          <rect width={n.w} height={H} rx={10} fill="#111113" stroke="#fff" strokeOpacity={0.12} />
          <path d={`M10 0.75 H${n.w - 10}`} stroke="#fff" strokeOpacity={0.09} />
          <rect
            width={n.w}
            height={H}
            rx={10}
            fill="none"
            strokeWidth={1.5}
            className={`hero-ring-${n.ring}`}
          />
          <rect x={12} y={15} width={30} height={30} rx={7} fill="#18181B" stroke="#fff" strokeOpacity={0.1} />
          <text x={27} y={34} textAnchor="middle" fill={n.tint} className="font-mono text-[12px] font-semibold">
            {n.mono}
          </text>
          <text x={52} y={27} fill="#FAFAFA" className="text-[13px] font-medium">
            {n.title}
          </text>
          <text x={52} y={44} fill="#8E8E98" className="font-mono text-[11px]">
            {n.sub}
          </text>
          {n.result && (
            <text x={2} y={H + 19} className="hero-result font-mono text-[11px]">
              <tspan fill="#6EE7B7">{n.result[0]}</tspan>
              <tspan fill="#A1A1AA" dx={8}>
                {n.result[1]}
              </tspan>
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

/** The product in one picture. Animation is pure CSS, so this stays a cheap, static component. */
export function FlowHero({ narrow = false }: { narrow?: boolean }) {
  return (
    <figure className="min-w-0">
      {!narrow && <Diagram flow={WIDE} className="hidden sm:block" />}
      <Diagram flow={NARROW} className={cn('mx-auto max-w-[400px]', !narrow && 'sm:hidden')} />
      <figcaption className="mt-3 text-xs text-faint">
        Example: one ₹1,499.00 payment, a Hindi order message and an air waybill.
      </figcaption>
    </figure>
  );
}
