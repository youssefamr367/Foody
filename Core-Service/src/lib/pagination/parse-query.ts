import { PaginationParams, FilterParams } from "./cursor-pagination";

const DEFAULT_SORT_BY = "createdAt";
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 1000;

export function parsePaginationQuery(
  query: Record<string, any>,
  allowedSortBy: string[] = ["createdAt"],
): PaginationParams {
  const sortBy = allowedSortBy.includes(query.sortBy as string)
    ? (query.sortBy as string)
    : DEFAULT_SORT_BY;

  return {
    cursor: query.cursor as string,
    limit: parseLimit(query.limit),
    sortBy,
    sortOrder: query.sortOrder === "desc" ? "desc" : "asc",
  };
}

/**
 * Absent, non-numeric, zero, negative and fractional input all resolve to a
 * usable integer. Without this a missing limit became NaN, knex dropped the
 * LIMIT clause entirely and the whole table came back with hasMore: false.
 */
function parseLimit(raw: unknown): number {
  // `?limit=` arrives as an empty string, which Number() would turn into 0
  if (raw === undefined || raw === null || raw === "") {
    return DEFAULT_LIMIT;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_LIMIT;
  }
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(parsed)));
}

// filter
// GET /api/users?filter[status][eq]=active&filter[age][gte]=25&filter[age][lte]=40&filter[id][in]=1,2,3
// {
//     filter: {
//         age: { gte: '25', lte: '40' },
//         status: { eq: 'active' },
//        id: { in: '1,2,3' }
//     }
// }

export function parseFilters(
  query: Record<string, any>,
  allowedFields: string[],
): FilterParams[] {
  const filters: FilterParams[] = [];

  const rawFilters = query.filter;

  if (!rawFilters || typeof rawFilters !== "object") {
    return filters;
  }

  const allowedOperators = ["eq", "gt", "lt", "lte", "gte", "like", "in"];

  for (const field of allowedFields) {
    const fieldFilters = (rawFilters as Record<string, unknown>)[field];

    if (!fieldFilters || typeof fieldFilters !== "object") {
      continue;
    }

    for (const [operator, value] of Object.entries(fieldFilters)) {
      if (!allowedOperators.includes(operator)) {
        continue;
      }

      filters.push({
        field,
        operator: operator as FilterParams["operator"],
        value: normalizeFilterValue(
          operator as FilterParams["operator"],
          value,
        ),
      });
    }
  }

  return filters;
}

/**
 * `in` takes a comma-separated list, so split it here. Handing the raw string
 * to whereIn produced `where id in ('1,2,3')`, which Postgres rejects with
 * `invalid input syntax for type bigint: "1,2,3"`. Repeated query keys already
 * arrive as an array and pass through untouched.
 */
function normalizeFilterValue(
  operator: FilterParams["operator"],
  value: unknown,
): string | string[] {
  if (operator !== "in") {
    return value as string | string[];
  }
  if (Array.isArray(value)) {
    return value.map((v) => String(v).trim()).filter((v) => v.length > 0);
  }
  return String(value)
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}


// rawFilters = {
//   status: {
//     eq: "placed"
//   },
//   total: {
//     gte: "5000"
//   }
// };