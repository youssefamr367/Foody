import {env} from "../config/env";
import {AppError} from "../error/AppError";

// Region codes are normalized to lowercase. Country codes from core may
// arrive uppercase ("EG") or from clients in either case; the router
// always works on lowercase.
const set = new Set(env.regions.map((r) => r.toLowerCase()));
export const REGIONS: ReadonlyArray<string> = env.regions;

export function normalizeRegion(candidate: string | undefined | null): string | undefined {
    return typeof candidate === "string" ? candidate.toLowerCase() : undefined;
}

export function isRegion(candidate: string | undefined | null): candidate is string {
    const norm = normalizeRegion(candidate);
    return !!norm && set.has(norm);
}

/**
 * Resolves a single concrete shard. `"all"` is deliberately not accepted here —
 * it is a fan-out marker for reads, never a write target. A bad or fan-out
 * value is a client fault, so this raises an operational 400 rather than a
 * plain `Error` that would surface as 500 (CLAUDE.md §8).
 */
export function assertRegion(candidate: string | undefined | null): string {
    const norm = normalizeRegion(candidate);
    if (!norm || !set.has(norm)) {
        throw new AppError(`Unknown region: "${candidate}". Known: ${env.regions.join(",")}`, 400);
    }
    return norm;
}
