import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import { loadRootEnv } from '@playground/shared/env';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Loads the repository-root `.env`.
 *
 * Next only reads `.env` files from the app directory, but this monorepo keeps
 * one environment file at the root so the web app, realtime server and worker
 * cannot drift apart on shared values such as REALTIME_SHARED_SECRET. Loading
 * it here populates `process.env` before Next reads any configuration.
 */
loadRootEnv({ cwd: here });

const config: NextConfig = {
  reactStrictMode: true,

  // Workspace packages ship TypeScript source rather than a build step, so Next
  // has to compile them alongside the app.
  transpilePackages: [
    '@playground/shared',
    '@playground/db',
    '@playground/ai',
    '@playground/collab',
    '@playground/canvas',
  ],

  // The monorepo root holds the lockfile and the shared packages.
  outputFileTracingRoot: path.join(here, '../../'),

  experimental: {
    // Server Actions receive canvas snapshots and file metadata.
    serverActions: { bodySizeLimit: '8mb' },
  },

  serverExternalPackages: ['argon2', 'nodemailer', 'ioredis'],

  /**
   * Lets webpack resolve the `.js` specifiers the workspace packages use.
   *
   * `apps/realtime` and `apps/worker` run under Node's ESM loader with
   * `moduleResolution: NodeNext`, which *requires* explicit `.js` extensions in
   * relative imports. Next resolves with bundler semantics, where those
   * extensions do not exist on disk. Aliasing `.js` → `.ts`/`.tsx` lets one set
   * of source files serve both without duplicating the packages or loosening
   * the server's module resolution.
   */
  webpack: (config) => {
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js'],
      '.mjs': ['.mts', '.mjs'],
      '.cjs': ['.cts', '.cjs'],
    };
    return config;
  },

  turbopack: {
    resolveExtensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json'],
  },

  eslint: {
    // Lint is a separate pipeline step; failing the build on a style warning
    // during `next build` hides real compile errors behind lint noise.
    ignoreDuringBuilds: true,
  },

  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            // Camera/microphone are required by the playground itself, so they
            // stay enabled for same-origin; everything else is off.
            value: 'camera=(self), microphone=(self), display-capture=(self), geolocation=()',
          },
        ],
      },
    ];
  },
};

export default config;
