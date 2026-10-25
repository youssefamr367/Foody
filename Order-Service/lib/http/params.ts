import {AppError} from "../error/AppError";

/**
 * Path/query params are validated inline by controllers (CLAUDE.md §8). The
 * public order id is a UUID column, so an unvalidated segment reaches Postgres
 * and raises `22P02 invalid input syntax for type uuid`, which is not an
 * AppError and therefore surfaced as 500. Validate the shape first and report
 * it as the client fault it is.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseUuidParam(value: unknown, paramName: string): string {
    const candidate = typeof value === "string" ? value : "";
    if (!UUID_RE.test(candidate)) {
        throw new AppError(`invalid ${paramName}`, 400);
    }
    return candidate;
}
