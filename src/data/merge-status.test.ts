import {describe, itCases} from '@augment-vir/test';
import {createMergeStatus, MergeBlocker} from './merge-status.js';

describe(createMergeStatus.name, () => {
    itCases(createMergeStatus, [
        {
            it: 'keeps a mergeable status',
            input: {
                canMerge: true,
                blockers: [],
            },
            expect: {
                canMerge: true,
                blockers: [],
            },
        },
        {
            it: 'keeps a status the forge is still computing',
            input: {
                canMerge: undefined,
                blockers: [],
            },
            expect: {
                canMerge: undefined,
                blockers: [],
            },
        },
        {
            it: 'blocks on any blocker, deduplicated and in enum order',
            input: {
                canMerge: undefined,
                blockers: [
                    MergeBlocker.Draft,
                    MergeBlocker.Checks,
                    MergeBlocker.Draft,
                ],
            },
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.Checks,
                    MergeBlocker.Draft,
                ],
            },
        },
        {
            it: 'gives a reasonless block an unknown blocker',
            input: {
                canMerge: false,
                blockers: [],
            },
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.Unknown,
                ],
            },
        },
    ]);
});
