import {type HttpMethod} from '@augment-vir/common';

/**
 * Thrown when a forge responds with a non-success HTTP status that isn't more specifically an auth
 * or rate limit failure.
 *
 * @category Error
 */
export class ForgeHttpError extends Error {
    public override readonly name = 'ForgeHttpError';
    public readonly status: number;
    public readonly method: HttpMethod;
    public readonly url: string;
    /** Parsed JSON, the raw text when the body isn't JSON, or `undefined` when it's empty. */
    public readonly responseBody: unknown;

    constructor({
        status,
        method,
        url,
        responseBody,
    }: Readonly<{
        status: number;
        method: HttpMethod;
        url: string;
        responseBody: unknown;
    }>) {
        super(`${method} ${url} failed with HTTP ${status}.`);
        this.status = status;
        this.method = method;
        this.url = url;
        this.responseBody = responseBody;
    }
}
