import {assert} from '@augment-vir/assert';
import {createArray, wait} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {cacheCall, createConcurrencyLimiter} from './request-helpers.js';

describe(createConcurrencyLimiter.name, () => {
    it('runs at most the limit at once, in order', async () => {
        const limit = createConcurrencyLimiter(2);
        const counts = {
            current: 0,
            max: 0,
        };
        const started: number[] = [];

        const results = await Promise.all(
            createArray(5, (index) => index).map(async (index) => {
                return await limit(async () => {
                    started.push(index);
                    counts.current++;
                    counts.max = Math.max(counts.max, counts.current);
                    await wait({
                        milliseconds: 5,
                    });
                    counts.current--;
                    return index * 10;
                });
            }),
        );

        assert.deepEquals(
            {
                results,
                started,
                max: counts.max,
            },
            {
                results: [
                    0,
                    10,
                    20,
                    30,
                    40,
                ],
                started: [
                    0,
                    1,
                    2,
                    3,
                    4,
                ],
                max: 2,
            },
        );
    });
    it('frees the slot of a callback that rejects', async () => {
        const limit = createConcurrencyLimiter(1);

        await assert.throws(
            limit(async () => {
                await wait({
                    milliseconds: 1,
                });
                throw new Error('Request failed.');
            }),
            {
                matchMessage: 'Request failed.',
            },
        );
        assert.strictEquals(await limit(async () => await Promise.resolve('next')), 'next');
    });
});

describe(cacheCall.name, () => {
    it('runs the callback once for every call', async () => {
        const calls = {
            count: 0,
        };
        const callCached = cacheCall(async () => {
            calls.count++;
            return await Promise.resolve('value');
        });

        assert.deepEquals(
            {
                results: await Promise.all([
                    callCached(),
                    callCached(),
                ]),
                later: await callCached(),
                count: calls.count,
            },
            {
                results: [
                    'value',
                    'value',
                ],
                later: 'value',
                count: 1,
            },
        );
    });
});
