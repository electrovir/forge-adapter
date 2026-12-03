import {describe, itCases} from '@augment-vir/test';
import {countThreads} from './review-thread.js';

describe(countThreads.name, () => {
    itCases(countThreads, [
        {
            it: 'counts resolved threads out of all of them',
            input: [
                {
                    isResolved: true,
                },
                {
                    isResolved: false,
                },
                {
                    isResolved: true,
                },
            ],
            expect: {
                resolved: 2,
                total: 3,
            },
        },
        {
            it: 'counts no threads',
            input: [],
            expect: {
                resolved: 0,
                total: 0,
            },
        },
    ]);
});
