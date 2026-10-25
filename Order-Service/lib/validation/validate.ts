import {plainToInstance} from "class-transformer";
import {validate, ValidationError} from "class-validator";
import {AppError} from "../error/AppError";

function flattenMessages(errors: ValidationError[]): string[] {
    const out: string[] = [];
    for (const e of errors) {
        if (e.constraints) out.push(...Object.values(e.constraints));
        if (e.children && e.children.length > 0) out.push(...flattenMessages(e.children));
    }
    return out;
}

/**
 * `express.json()` skips bodies whose Content-Type isn't JSON, leaving
 * `req.body` undefined, and a JSON scalar body (`"x"`, `12`) parses to a
 * non-object. `plainToInstance` throws on both, so normalise to `{}` first and
 * let class-validator report the missing fields as a normal 400.
 */
function asPlainObject(body: unknown): object {
    return typeof body === "object" && body !== null && !Array.isArray(body) ? body : {};
}

export async function validateBody<T extends object>(
    cls: new () => T,
    body: unknown,
): Promise<T> {
    const instance = plainToInstance(cls, asPlainObject(body));
    const errors = await validate(instance, {whitelist: true});

    if (errors.length > 0) {
        const messages = flattenMessages(errors);
        throw new AppError(messages.join("\n") || "Validation failed", 400);
    }
    return instance;
}
