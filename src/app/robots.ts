import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin', '/admin/', '/auth/', '/overlay', '/overlay/'],
      },
    ],
    sitemap: 'https://talksync-nu.vercel.app/sitemap.xml',
  };
}
