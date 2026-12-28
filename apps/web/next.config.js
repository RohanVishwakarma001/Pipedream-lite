// Where this server (not the browser) finds the API. The browser only ever talks to the site's own
// origin, which keeps the session cookie first-party and makes /webhook URLs work on any domain.
const API = (process.env.NEXT_PUBLIC_SERVER_URL || 'http://localhost:4000').replace(/\/+$/, '');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${API}/api/:path*` },
      { source: '/webhook/:path*', destination: `${API}/webhook/:path*` },
    ];
  },
};

module.exports = nextConfig;
