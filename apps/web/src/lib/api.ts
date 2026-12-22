/**
 * API client. Uses relative URLs by default (Vite dev/preview proxy or a
 * same-origin deployment). Set VITE_API_URL only for a cross-origin API.
 * Session cookie is sent with credentials; never tokens in JS storage.
 */
const base = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export class ApiClientError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function parseError(res: Response): Promise<ApiClientError> {
  let code = "request_failed";
  let message = `Request failed (${res.status})`;
  try {
    const body = await res.json();
    if (body?.error?.code) code = body.error.code;
    if (body?.error?.message) message = body.error.message;
    if (Array.isArray(body?.error?.details)) {
      const first = body.error.details[0];
      if (first?.message) message = `${first.path ? `${first.path}: ` : ""}${first.message}`;
    }
  } catch {
    /* non-JSON error body */
  }
  return new ApiClientError(res.status, code, message);
}

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    ...init,
  });
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const apiGet = <T>(path: string) => api<T>(path);
export const apiPost = <T>(path: string, body: unknown = {}) =>
  api<T>(path, { method: "POST", body: JSON.stringify(body) });
export const apiPatch = <T>(path: string, body: unknown = {}) =>
  api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
export const apiDelete = <T>(path: string) => api<T>(path, { method: "DELETE" });

/** Download a binary endpoint (PDF/photo) as a blob and save it. */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const res = await fetch(`${base}${path}`, { credentials: "include" });
  if (!res.ok) throw await parseError(res);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Fetch a binary endpoint as an object URL (for <img> previews). */
export async function fetchObjectUrl(path: string): Promise<string> {
  const res = await fetch(`${base}${path}`, { credentials: "include" });
  if (!res.ok) throw await parseError(res);
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
