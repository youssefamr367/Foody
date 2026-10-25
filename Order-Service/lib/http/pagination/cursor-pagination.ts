import {Knex} from "knex";

export interface PaginationParams {
    cursor?: string;
    limit: number;
    sortBy: string;
    sortOrder: "asc" | "desc";
}

export interface FilterParams {
    field: string;
    operator: "eq" | "gt" | "lt" | "lte" | "gte" | "in" | "like";
    value: string | string[];
}

export interface PaginationMeta {
    nextCursor: string | null;
    hasMore: boolean;
    count: number;
}

function camelToSnake(str: string): string {
    return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/**
 * Serialises a cursor value for a `TIMESTAMP` (without time zone) column.
 *
 * Those columns hold wall-clock time: `NOW()` under session TZ Africa/Cairo
 * writes `2026-10-13 00:11:17`, and the pg driver reads it back as a local
 * Date, so `toISOString()` renders the correct instant `2026-10-12T21:11:17Z`.
 * Handing that UTC string back as a cursor is wrong: Postgres discards the `Z`
 * for a `timestamp` column and compares `21:11:17` against a stored `00:11:17`,
 * which quietly returns an empty page instead of the next one.
 *
 * Emitting the same wall-clock form the column stores makes the round trip
 * exact. This assumes the Node process and the Postgres session share a time
 * zone, which holds because both read the host's. Switching the columns to
 * `TIMESTAMPTZ` would remove the assumption entirely — see the note in
 * `docs/api-test-report.md` §12.
 */
function pad(n: number, width = 2): string {
    return String(n).padStart(width, "0");
}

function toWallClock(d: Date): string {
    return (
        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
        `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
    );
}

export function applyCursorPagination(
    query: Knex.QueryBuilder,
    params: PaginationParams,
): Knex.QueryBuilder {
    if (!params.sortBy) return query;
    const dbColumn = camelToSnake(params.sortBy);
    if (params.cursor) {
        const op = params.sortOrder === "asc" ? ">" : "<";
        query = query.where(dbColumn, op, params.cursor);
    }
    return query.orderBy(dbColumn, params.sortOrder).limit(params.limit + 1);
}

export function applyFilters(
    query: Knex.QueryBuilder,
    filters: FilterParams[],
): Knex.QueryBuilder {
    for (const filter of filters) {
        switch (filter.operator) {
            case "eq":
                query.where(filter.field, filter.value);
                break;
            case "gt":
                query.where(filter.field, ">", filter.value);
                break;
            case "lt":
                query.where(filter.field, "<", filter.value);
                break;
            case "lte":
                query.where(filter.field, "<=", filter.value);
                break;
            case "gte":
                query.where(filter.field, ">=", filter.value);
                break;
            case "like":
                query.whereLike(filter.field, `%${filter.value}%`);
                break;
            case "in":
                query.whereIn(
                    filter.field,
                    Array.isArray(filter.value) ? filter.value : [filter.value],
                );
                break;
        }
    }
    return query;
}

export function buildPaginationResult<T>(
    rows: T[],
    limit: number,
    sortBy: string,
): {data: T[]; meta: PaginationMeta} {
    const hasMore = rows.length > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    let nextCursor: string | null = null;

    if (hasMore && data.length > 0) {
        // `applyCursorPagination` sorts on the snake_case column, and the rows
        // handed back here are raw DB rows, so the cursor has to be read under
        // that same name. Reading the camelCase key yielded `undefined`, which
        // `String()` turned into the literal "undefined" — a cursor the next
        // request could not use. The camelCase fallback covers call sites that
        // pass already-mapped entities.
        const lastItem = data[data.length - 1] as Record<string, unknown>;
        const raw = lastItem[camelToSnake(sortBy)] ?? lastItem[sortBy];
        if (raw instanceof Date) nextCursor = toWallClock(raw);
        else if (raw !== undefined && raw !== null) nextCursor = String(raw);
    }
    return {
        data,
        meta: {nextCursor, hasMore, count: data.length},
    };
}
