import {wait} from '@augment-vir/common';

/**
 * Same as `fetch` but starts each request a moment after the previous one, so live runs stay under
 * public and self-hosted servers' rate limits.
 */
export function createSpacedFetch(): typeof globalThis.fetch {
    const queue = {
        previous: Promise.resolve(),
    };

    return async (input, init) => {
        const turn = queue.previous;
        queue.previous = turn.then(async () => {
            await wait({
                milliseconds: 1250,
            });
        });
        await turn;
        return await globalThis.fetch(input, init);
    };
}
