import {
  Braces,
  Globe,
  Mail,
  MessageSquare,
  ScrollText,
  Split,
  Timer,
  Webhook,
  type LucideIcon,
} from 'lucide-react';

export const NODE_META: Record<string, { icon: LucideIcon; tint: string; kind: string }> = {
  webhook_trigger: { icon: Webhook, tint: '#FAFAFA', kind: 'Trigger' },
  http_request: { icon: Globe, tint: '#7DD3FC', kind: 'HTTP request' },
  transform: { icon: Braces, tint: '#D6D3D1', kind: 'Transform' },
  filter: { icon: Split, tint: '#6EE7B7', kind: 'Filter' },
  delay: { icon: Timer, tint: '#FCD34D', kind: 'Delay' },
  slack_notify: { icon: MessageSquare, tint: '#ECB22E', kind: 'Slack' },
  log: { icon: ScrollText, tint: '#A1A1AA', kind: 'Log' },
  email: { icon: Mail, tint: '#FDA4AF', kind: 'Email' },
};

export interface Brand {
  mono: string;
  tint: string;
  name: string;
}

const BRANDS: Array<Brand & { match: RegExp }> = [
  { match: /\bstripe\b/i, mono: 'St', tint: '#9A93FF', name: 'Stripe' },
  { match: /paypal/i, mono: 'Pp', tint: '#7DB3FF', name: 'PayPal' },
  { match: /shippo/i, mono: 'Sp', tint: '#F4F4F5', name: 'Shippo' },
  { match: /woocommerce/i, mono: 'Wo', tint: '#C08BE0', name: 'WooCommerce' },
  { match: /hubspot/i, mono: 'Hs', tint: '#FF9A7A', name: 'HubSpot' },
  { match: /twilio/i, mono: 'Tw', tint: '#FF7A8A', name: 'Twilio' },
  { match: /razorpay|\brzp\b/i, mono: 'Rz', tint: '#5AA9FF', name: 'Razorpay' },
  { match: /whatsapp|graph\.facebook\.com/i, mono: 'Wa', tint: '#25D366', name: 'WhatsApp' },
  { match: /shiprocket/i, mono: 'Sr', tint: '#F4F4F5', name: 'Shiprocket' },
  { match: /shopify/i, mono: 'Sh', tint: '#A3CF52', name: 'Shopify' },
  { match: /zoho/i, mono: 'Zo', tint: '#F87171', name: 'Zoho' },
  { match: /google sheets|sheets\.googleapis\.com/i, mono: 'Gs', tint: '#4ADE80', name: 'Google Sheets' },
  { match: /slack/i, mono: 'Sl', tint: '#ECB22E', name: 'Slack' },
];

/** Spots the first service named in a node's name or URL, so its card can carry that monogram. */
export function detectBrand(...hints: unknown[]): Brand | null {
  const text = hints.filter((h) => typeof h === 'string').join(' ');
  let first: Brand | null = null;
  let at = Infinity;
  for (const brand of BRANDS) {
    const i = text.search(brand.match);
    if (i !== -1 && i < at) {
      first = brand;
      at = i;
    }
  }
  return first;
}
