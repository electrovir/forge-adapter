import {type HttpMethod} from '@augment-vir/common';
import {type AnyDuration} from 'date-vir';

/**
 * Thrown when a forge request, including its retries, outlasts the forge's `timeout`.
 *
 * @category Error
 */
export class ForgeTimeoutError extends Error {
    public override readonly name = 'ForgeTimeoutError';
    public readonly method: HttpMethod;
    public readonly url: string;
    public readonly timeout: Readonly<AnyDuration>;

    constructor({
        method,
        url,
        timeout,
        cause,
    }: Readonly<{
        method: HttpMethod;
        url: string;
        timeout: Readonly<AnyDuration>;
        cause: unknown;
    }>) {
        super(`${method} ${url} timed out after ${JSON.stringify(timeout)}.`, {
            cause,
        });
        this.method = method;
        this.url = url;
        this.timeout = timeout;
    }
}
