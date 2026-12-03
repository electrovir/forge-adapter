import {type FullDate} from 'date-vir';

/**
 * Thrown when a forge reports that its rate limit has been reached.
 *
 * @category Error
 */
export class RateLimitedError extends Error {
    public override readonly name = 'RateLimitedError';
    /** When the forge says the limit resets. `undefined` when the forge didn't say. */
    public readonly resetAt: Readonly<FullDate> | undefined;

    constructor({
        message,
        resetAt,
    }: Readonly<{
        message: string;
        resetAt: Readonly<FullDate> | undefined;
    }>) {
        super(message);
        this.resetAt = resetAt;
    }
}
