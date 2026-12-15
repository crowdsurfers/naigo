// Reading our own /api routes. A route can answer with a plain-text "Internal Server Error" (a crashed
// or restarting server, a proxy page), so never let a raw JSON parse error reach the person.

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Parse a JSON body; non-JSON or a non-2xx status becomes an ApiError with a friendly message. */
export async function readJson<T = any>(res: Response, what = "live data"): Promise<T> {
  const text = await res.text().catch(() => "");
  let j: any = undefined;
  try {
    j = text ? JSON.parse(text) : undefined;
  } catch {
    /* not JSON: handled below */
  }
  if (!res.ok) {
    const msg = j && typeof j.error === "string" ? j.error : `Couldn't load ${what} (server error ${res.status}).`;
    throw new ApiError(msg, res.status);
  }
  if (j === undefined) throw new ApiError(`Couldn't load ${what} (the server sent an unexpected reply).`, res.status);
  return j as T;
}

/** Retry waits for live data: quick at first, then every 30 s. */
export const API_RETRY_DELAYS = [2000, 5000, 10000, 20000, 30000];
export const retryDelay = (attempt: number) => API_RETRY_DELAYS[Math.min(attempt, API_RETRY_DELAYS.length - 1)];

/** 4xx (other than 408/429) means the request itself is wrong: retrying won't help. */
export const isRetryable = (e: unknown) =>
  !(e instanceof ApiError) || e.status >= 500 || e.status === 408 || e.status === 429 || e.status < 400;
