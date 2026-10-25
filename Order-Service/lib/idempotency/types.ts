export interface IdempotencyOptions {
    strict?: boolean;
}

/**
 * What a stored idempotency record holds. The status is part of the record
 * because a replay has to reproduce the original response line, not assume 200.
 */
export interface ReplayEntry {
    status: number;
    body: unknown;
}
