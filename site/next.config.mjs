import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import createMDX from '@next/mdx';

const require = createRequire(import.meta.url);
const { i18n } = require('./next-i18next.config.js');

// Use string-based plugin references for Turbopack compatibility (Next.js 16+)
// See: https://github.com/vercel/next.js/issues/71819
const withMDX = createMDX({
  extension: /\.mdx?$/,
  options: {
    remarkPlugins: ['remark-gfm'],
    rehypePlugins: ['rehype-slug', 'rehype-autolink-headings'],
  },
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** @type {import('next').NextConfig} */
const nextConfig = {
  pageExtensions: ['ts', 'tsx', 'md', 'mdx'],
  reactStrictMode: true,
  images: {
    // Small widths for the phone mockups (about 100-300 CSS px): the browser can pick an image
    // close to the displayed size instead of shrinking a 640 px one several times (jaggy).
    imageSizes: [32, 48, 64, 96, 128, 160, 192, 256, 320, 384, 480],
    // PhoneMockup asks for quality 90 (sharper UI text); Next 16 only allows listed qualities.
    qualities: [75, 90],
  },
  output: 'standalone',
  i18n,
  // Silence workspace root warning by pointing tracing to repo root
  outputFileTracingRoot: path.join(__dirname, '..'),
  async redirects() {
    return [
      // The old Markdown docs (QUICK_START, USER_MANUAL) were removed; the
      // online guide replaces them.
      {
        source: '/fi/docs/:path*',
        destination: '/guide',
        permanent: true,
        locale: false,
      },
      {
        source: '/docs/:path*',
        destination: '/guide',
        permanent: true,
      },
      // The app and the Play Store listing reference /privacy-policy, but the
      // marketing-site privacy page lives at /privacy. Redirect so that URL
      // resolves (otherwise the Play Data Safety privacy URL 404s).
      {
        source: '/privacy-policy',
        destination: '/privacy',
        permanent: true,
      },
    ];
  },
};

export default withMDX(nextConfig);
