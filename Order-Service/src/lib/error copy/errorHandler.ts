import type {Request, Response, NextFunction} from "express";
import {logger} from "../logger/logger";
import {AppError} from "./AppError";

/**
 * Middleware upstream of us (body-parser, in particular) reports client faults
 * as plain `Error`s carrying a `status`/`statusCode` and a `type`. Treating
 * those as unknown failures turned a malformed or oversized request body into
 * a 500, which told the caller nothing and — for the Kashier webhook — invited
 * an endless retry loop. Map the ones we recognise onto operational AppErrors
 * with stable wording; anything else still becomes a non-operational 500.
 */
const BODY_PARSER_MESSAGES: Record<string, string> = {
    "entity.parse.failed": "MalformedJsonBody",
    "entity.too.large": "PayloadTooLarge",
    "encoding.unsupported": "UnsupportedContentEncoding",
    "entity.verify.failed": "MalformedJsonBody",
};

function toAppError(err: Error): AppError {
    if (err instanceof AppError) return err;

    const candidate = err as Error & {status?: unknown; statusCode?: unknown; type?: unknown};
    const raw = typeof candidate.status === "number" ? candidate.status : candidate.statusCode;
    const status = typeof raw === "number" ? raw : undefined;

    if (status !== undefined && status >= 400 && status < 500) {
        const type = typeof candidate.type === "string" ? candidate.type : undefined;
        const message = (type && BODY_PARSER_MESSAGES[type]) ?? candidate.message ?? "Bad Request";
        return new AppError(message, status, true);
    }

    return new AppError(err?.message ?? "Unknown error", 500, false);
}

export function errorHandler(
    err: Error,
    req: Request,
    res: Response,
    _next: NextFunction,
) {
    const appErr = toAppError(err);
    const operational = appErr.isOperational;

    logger.error(appErr.message, {
        statusCode: appErr.statusCode,
        stack: appErr.stack,
        operational,
        path: req.originalUrl,
        method: req.method,
        correlationId: req.correlationId,
    });

    if (operational) {
        return res.status(appErr.statusCode).json({error: appErr.message});
    }
    return res.status(500).json({error: "Something went wrong"});
}
