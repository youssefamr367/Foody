import {Request, Response, NextFunction} from "express";
import {ICacheProvider} from "../../pkg/cache/cache.interface";
import {container} from "../di/container";
import {TOKENS} from "../di/tokens";
import {toSeconds} from "../../pkg/utils/time";
import {IdempotencyOptions, ReplayEntry} from "./types";

const TTL = toSeconds(1, "d");

/**
 * Records written before the status became part of the entry are bare response
 * bodies. Replay those as 200 so a rolling deploy doesn't 500 on them; the
 * shape self-heals as the old records expire.
 */
function parseReplay(cached: string): ReplayEntry {
    const parsed = JSON.parse(cached) as unknown;
    if (
        typeof parsed === "object" &&
        parsed !== null &&
        typeof (parsed as ReplayEntry).status === "number" &&
        "body" in parsed
    ) {
        return parsed as ReplayEntry;
    }
    return {status: 200, body: parsed};
}

// Phase 0 implementation: Redis-only. DB-backed durable store is activated in
// Phase 1 when the `idempotency_keys` table lands.
export function idempotency(options: IdempotencyOptions = {}) {
    const {strict = false} = options;

    return async (req: Request, res: Response, next: NextFunction) => {
        if (!["POST", "PATCH", "PUT"].includes(req.method)) return next();

        const idempotencyKey = req.headers["idempotency-key"];

        if (typeof idempotencyKey !== "string" || idempotencyKey.length === 0) {
            if (strict) {
                return res.status(400).json({error: "Missing Idempotency-Key header"});
            }
            return next();
        }

        try {
            const cacheProvider = container.resolve<ICacheProvider>(TOKENS.CacheProvider);
            const key = `idempotency:${req.method}:${req.originalUrl}:${idempotencyKey}`;

            const cached = await cacheProvider.get(key);
            if (cached) {
                const replay = parseReplay(cached);
                return res.status(replay.status).json(replay.body);
            }

            const originalJson = res.json.bind(res);
            res.json = ((body: unknown) => {
                // Only a success is replayable. Caching failures turned a retry
                // of a rejected write into HTTP 200 carrying an error body, and
                // the wrong answer stuck for the full TTL. Same guard as
                // `withCache`.
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    const entry: ReplayEntry = {status: res.statusCode, body};
                    cacheProvider.set(key, JSON.stringify(entry), TTL).catch(() => {});
                }
                return originalJson(body);
            }) as Response["json"];

            next();
        } catch {
            if (strict) {
                return res.status(503).json({error: "Idempotency service unavailable"});
            }
            next();
        }
    };
}
