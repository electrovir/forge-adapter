import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {createSpacedFetch} from './spaced-fetch.mock.js';

describe(createSpacedFetch.name, () => {
    it('waits between requests', async () => {
        const fetch = createSpacedFetch();
        const startedAt = Date.now();
        const responses = await Promise.all([
            fetch('data:,first'),
            fetch('data:,second'),
        ]);

        assert.deepEquals(
            {
                bodies: await Promise.all(responses.map(async (response) => await response.text())),
                isSpaced: Date.now() - startedAt >= 1000,
            },
            {
                bodies: [
                    'first',
                    'second',
                ],
                isSpaced: true,
            },
        );
    });
});
