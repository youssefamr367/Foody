import {Knex} from "knex";
import {AppError} from "../../error/AppError";

export const InvalidCursorError = new AppError('Invalid cursor', 400);

export interface PaginationParams {
    cursor?: string;
    limit: number;
    sortBy: string;
    sortOrder: 'asc' | 'desc';  //ORDER BY id DESC
}

export interface FilterParams {
    field: string;
    operator: 'eq' | 'gt' | 'lt' | 'lte' | 'gte' | 'in' | 'like';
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

export interface DecodedCursor {
    v: string | Date;
    id: number;
}

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;


export function encodeCursor(value: unknown, id: number | string): string {
    const v = value instanceof Date ? value.toISOString() : String(value);
    return Buffer.from(JSON.stringify({v, id: Number(id)})).toString('base64url');
}


export function decodeCursor(raw: string): DecodedCursor {
    let parsed: unknown;
    try {
        parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    } catch {
        throw InvalidCursorError;
    }
    const {v, id} = (parsed ?? {}) as {v?: unknown; id?: unknown};
    if (typeof v !== 'string' || !Number.isInteger(id)) {
        throw InvalidCursorError;
    }

    if (ISO_DATETIME.test(v)) {
        const asDate = new Date(v);
        if (Number.isNaN(asDate.getTime())) {
            throw InvalidCursorError;
        }
        return {v: asDate, id: id as number};
    }
    return {v, id: id as number};
}


export function applyCursorPagination<T>( query: Knex.QueryBuilder, params: PaginationParams ): Knex.QueryBuilder {
    if(!params.sortBy) {
        return query;
    }
    const dbColumn = camelToSnake(params.sortBy);
    const op = params.sortOrder === 'asc' ? '>' : '<'

    if(params.cursor) {
        const {v, id} = decodeCursor(params.cursor);
        // Row-constructor comparison: exact, and an index on (sortBy, id) can
        // serve it directly. Assumes the sort column is NOT NULL — every
        // column in a sortBy allowlist is — since comparing a row against NULL
        // yields NULL and would silently drop the row.
        query = query.whereRaw(`(??, ??) ${op} (?, ?)`, [dbColumn, 'id', v, id]);
    }

    return query
        .orderBy(dbColumn, params.sortOrder)
        .orderBy('id', params.sortOrder)
        .limit(params.limit + 1);
}

export function applyFilters<T>( query: Knex.QueryBuilder, filters: FilterParams[] ): Knex.QueryBuilder {
    for (const filter of filters) {
       switch (filter.operator) {
           case 'eq': query.where(filter.field, filter.value); break;
           case 'gt': query.where(filter.field, '>', filter.value);break;
           case 'lt': query.where(filter.field, '<', filter.value);break;
           case 'lte': query.where(filter.field, '<=', filter.value);break;
           case 'gte': query.where(filter.field, '>=', filter.value);break;
           case 'like': query.whereLike(filter.field, `%${filter.value}%`);break; // LIKE bdu -> abdullah
           case 'in': query.whereIn(filter.field, Array.isArray(filter.value) ? filter.value : [filter.value]);break;
       }
    }
    return query;
}

export function buildPaginationResult<T>(rows: T[], limit: number, sortBy: string): {data: T[], meta: PaginationMeta} {
    const hasMore = rows.length > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    let nextCursor = null

    if(data.length > 0) {
          const lastItem = data[data.length - 1] as any;
          nextCursor = hasMore && lastItem ? encodeCursor(lastItem[sortBy], lastItem.id): null;
    }
    return {
        data,
        meta:{
            nextCursor: nextCursor,
            hasMore: hasMore,
            count: data.length,
        }
    }
}
