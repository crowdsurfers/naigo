// Goals this browser just created. The home list keeps retrying until they show up, because right after
// creation the RPC may not list the new account under the owner yet, or may not show its creation tx.

export interface NewGoal {
  address: string;
  owner: string;
  ts: number; // when it was created (ms)
}

const KEY = "naigo:new-goals";
/** Older than this, a missing goal is no longer "new": stop waiting for it. */
export const NEW_GOAL_MAX_AGE = 5 * 60_000;

/** New goals of this owner that are still worth waiting for. */
export function recentNewGoals(list: NewGoal[], owner: string, now: number): string[] {
  return list.filter((g) => g.owner === owner && now - g.ts < NEW_GOAL_MAX_AGE).map((g) => g.address);
}

/** Addresses still loading: the owner's new goals not in the list yet, plus accounts the RPC reports as pending. */
export function stillLoading(expected: string[], found: string[], pending: string[]): string[] {
  const have = new Set(found);
  return [...new Set([...expected.filter((a) => !have.has(a)), ...pending])];
}

/** Drop entries that showed up or got too old. */
export function pruneNewGoals(list: NewGoal[], found: string[], now: number): NewGoal[] {
  const have = new Set(found);
  return list.filter((g) => !have.has(g.address) && now - g.ts < NEW_GOAL_MAX_AGE);
}

// --- browser storage (sessionStorage: this tab's session only) ---

export function readNewGoals(): NewGoal[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((g) => typeof g?.address === "string" && typeof g?.owner === "string" && Number.isFinite(g?.ts)) : [];
  } catch {
    return [];
  }
}

export function writeNewGoals(list: NewGoal[]) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable: the list just won't wait for new goals */
  }
}

export function rememberNewGoal(g: NewGoal) {
  writeNewGoals([...readNewGoals().filter((x) => x.address !== g.address), g]);
}
