export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: {
      error?: string;
      message?: string;
      issues?: Array<{ path: string; message: string }>;
    },
  ) {
    super(body.message ?? body.error ?? `request failed (${status})`);
  }

  /** A short, readable description for toasts and inline errors. */
  describe(): string {
    if (this.body.issues?.length) {
      return this.body.issues
        .map((issue) => `${issue.path || "body"}: ${issue.message}`)
        .join("; ");
    }
    return this.message;
  }
}

/** Calls the staff API (/admin/v1) with the session cookie. */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(`${API_URL}/admin/v1${path}`, {
    method: init.method ?? "GET",
    credentials: "include",
    headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, body);
  return body as T;
}
