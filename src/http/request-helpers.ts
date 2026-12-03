/**
 * Creates a function that runs at most `maxConcurrent` of the callbacks given to it at once,
 * starting the rest in the order they were given as earlier ones finish. Unlike `mapConcurrently`,
 * callers can share it across unrelated work. A callback must not wait on another callback given to
 * the same limiter, or both can wait forever.
 *
 * @category Internal
 */
export function createConcurrencyLimiter(maxConcurrent: number) {
    const running = {
        count: 0,
    };
    const waiting: Array<() => void> = [];

    return async function runLimited<Value>(callback: () => Promise<Value>) {
        if (running.count < maxConcurrent) {
            running.count++;
        } else {
            /** A finishing callback hands its slot straight to this one, so `count` stays put. */
            await new Promise<void>((resolve) => {
                waiting.push(resolve);
            });
        }

        try {
            return await callback();
        } finally {
            const next = waiting.shift();
            if (next) {
                next();
            } else {
                running.count--;
            }
        }
    };
}

/**
 * Wraps `callback` so that it only runs on the first call, and every call resolves to that first
 * call's result, including its rejection.
 *
 * @category Internal
 */
export function cacheCall<Value>(callback: () => Promise<Value>) {
    const cache: {
        promise?: Promise<Value> | undefined;
    } = {};

    return async function callCached() {
        cache.promise ||= callback();
        return await cache.promise;
    };
}
