import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

const BASE_URL = 'https://talksync-nu.vercel.app';

export default function sitemap(): MetadataRoute.Sitemap {
  const routes = [
    { path: '/', priority: 1.0, changeFrequency: 'weekly' as const },
    { path: '/ko', priority: 0.9, changeFrequency: 'weekly' as const },
    { path: '/en', priority: 0.9, changeFrequency: 'weekly' as const },
    { path: '/ja', priority: 0.9, changeFrequency: 'weekly' as const },
    { path: '/zh', priority: 0.9, changeFrequency: 'weekly' as const },
    { path: '/zh-TW', priority: 0.8, changeFrequency: 'weekly' as const },
    { path: '/vi', priority: 0.8, changeFrequency: 'weekly' as const },
    { path: '/th', priority: 0.8, changeFrequency: 'weekly' as const },
    { path: '/id', priority: 0.8, changeFrequency: 'weekly' as const },
    { path: '/es', priority: 0.8, changeFrequency: 'weekly' as const },
    { path: '/fr', priority: 0.8, changeFrequency: 'weekly' as const },
    { path: '/de', priority: 0.8, changeFrequency: 'weekly' as const },
    { path: '/pt', priority: 0.8, changeFrequency: 'weekly' as const },
    { path: '/ru', priority: 0.8, changeFrequency: 'weekly' as const },
    { path: '/studio', priority: 0.9, changeFrequency: 'weekly' as const },
    { path: '/billing', priority: 0.8, changeFrequency: 'monthly' as const },
    { path: '/terms', priority: 0.3, changeFrequency: 'yearly' as const },
    { path: '/privacy', priority: 0.3, changeFrequency: 'yearly' as const },
    { path: '/refund', priority: 0.3, changeFrequency: 'yearly' as const },
  ];

  return routes.map((route) => ({
    url: `${BASE_URL}${route.path}`,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
