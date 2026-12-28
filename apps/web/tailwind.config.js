/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/lib/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // Surfaces, darkest first.
        canvas: '#09090B',
        well: '#0C0C0E',
        surface: '#111113',
        raised: '#18181B',
        // Text, strongest first. `faint` is the lowest step that still passes 4.5:1 on `surface`.
        fg: '#FAFAFA',
        muted: '#A1A1AA',
        faint: '#85858F',
        // Hairlines.
        line: 'rgba(255,255,255,0.08)',
        'line-strong': 'rgba(255,255,255,0.16)',
        // Meaning: live = running or listening, queued = waiting or retrying, failed = broken.
        live: { DEFAULT: '#10B981', soft: '#6EE7B7' },
        queued: { DEFAULT: '#F59E0B', soft: '#FCD34D' },
        failed: { DEFAULT: '#EF4444', soft: '#FCA5A5' },
      },
      fontFamily: {
        sans: ['var(--font-geist-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-geist-mono)', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        '2xs': ['11px', '16px'],
        xs: ['12px', '16px'],
        sm: ['13px', '20px'],
      },
      letterSpacing: { heading: '-0.03em' },
      boxShadow: {
        highlight: 'inset 0 1px 0 0 rgba(255,255,255,0.06)',
        overlay:
          'inset 0 1px 0 0 rgba(255,255,255,0.06), 0 24px 48px -12px rgba(0,0,0,0.7)',
      },
      // Opacity only: a transform would break sticky and fixed children.
      keyframes: { 'page-in': { from: { opacity: '0' } } },
      animation: { 'page-in': 'page-in 180ms cubic-bezier(0.22, 1, 0.36, 1)' },
      transitionTimingFunction: { swift: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    },
  },
  plugins: [],
};
