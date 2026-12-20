export const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

export async function apiFetch(path: string, init?: RequestInit) {
  return fetch(`${API_BASE}${path}`, init);
}
