const apiBasePath = (import.meta.env.VITE_API_BASE_PATH || '/api').replace(/\/$/, '');

export function buildApiUrl(path: string) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${apiBasePath}${normalizedPath}`;
}
