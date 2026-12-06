export default function sitemap() {
  const lastModified = new Date();
  return [
    {
      url: 'https://parakh.xyz',
      lastModified,
      changeFrequency: 'weekly',
      priority: 1.0,
    },
    {
      url: 'https://parakh.xyz/analyze',
      lastModified,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    {
      url: 'https://parakh.xyz/about',
      lastModified,
      changeFrequency: 'monthly',
      priority: 0.7,
    },
    {
      url: 'https://parakh.xyz/login',
      lastModified,
      changeFrequency: 'monthly',
      priority: 0.5,
    },
    {
      url: 'https://pixpect.xyz',
      lastModified,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
  ];
}
