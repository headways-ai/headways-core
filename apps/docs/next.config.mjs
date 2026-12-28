import { createMDX } from 'fumadocs-mdx/next';

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  output: 'standalone',
  outputFileTracingRoot: process.cwd().replace(/\/apps\/docs$/, ''),
  images: { unoptimized: true },
  transpilePackages: ['@repo/ui'],
  logging: {
    incomingRequests: false,
  },
  async redirects() {
    return [
      // Renamed: the Sonner toast component is now documented as "Toast".
      {
        source: '/design/components/sonner',
        destination: '/design/components/toast',
        permanent: true,
      },
    ];
  },
};

const withMDX = createMDX();

export default withMDX(config);
