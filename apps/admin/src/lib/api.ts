// The admin calls the API on its own origin: in production Nginx on the admin domain forwards
// /api/auth/* and /admin/v1/* to the API replicas; in development next.config.ts rewrites them to
// the local API. Same-origin means a host-only session cookie, no CORS, and one image for every
// environment.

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
  const response = await fetch(`/admin/v1${path}`, {
    method: init.method ?? "GET",
    credentials: "same-origin",
    headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, body);
  return body as T;
}
