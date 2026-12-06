const DEFAULT_ALLOWED_ORIGINS = [
  'https://talksync-nu.vercel.app',
  'app://localhost',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

const BASE_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function getAllowedOrigins(): Set<string> {
  const allowed = new Set<string>(DEFAULT_ALLOWED_ORIGINS);
  const extraRaw = Deno.env.get('ALLOWED_CORS_ORIGINS') ?? '';
  for (const part of extraRaw.split(',')) {
    const trimmed = part.trim();
    if (trimmed) allowed.add(trimmed);
  }
  return allowed;
}

export function getCorsHeaders(req?: Request): Record<string, string> {
  const origin = req?.headers.get('Origin')?.trim() ?? '';
  if (!origin) {
    return { ...BASE_CORS_HEADERS };
  }

  const allowed = getAllowedOrigins();
  const resolvedOrigin = allowed.has(origin) ? origin : 'https://talksync-nu.vercel.app';

  return {
    ...BASE_CORS_HEADERS,
    'Access-Control-Allow-Origin': resolvedOrigin,
    Vary: 'Origin',
  };
}

export function handleCorsPreflight(req: Request): Response {
  return new Response('ok', { headers: getCorsHeaders(req) });
}

export function jsonResponse(body: unknown, status = 200, req?: Request): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...getCorsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}
