import {assert} from '@augment-vir/assert';
import {describe, it, itCases} from '@augment-vir/test';
import {
    CheckState,
    emptyCheckCounts,
    rollUpCheckState,
    summarizeCheckCounts,
    summarizeChecks,
    type Check,
} from './check-summary.js';
import {CiConclusion, CiStatus} from './ci.js';

function createCheck(overrides: Partial<Check>): Check {
    return {
        name: 'test',
        workflowName: 'Tests',
        isRequired: false,
        state: CheckState.Success,
        status: CiStatus.Completed,
        conclusion: CiConclusion.Success,
        description: '',
        url: 'https://ci.example.com/1',
        ...overrides,
    };
}

describe(summarizeChecks.name, () => {
    it('counts and lists checks, leaving out ignored names', () => {
        const failing = createCheck({
            name: 'lint',
            state: CheckState.Failure,
        });
        const pending = createCheck({
            name: 'build',
            state: CheckState.Pending,
        });

        assert.deepEquals(
            summarizeChecks({
                checks: [
                    failing,
                    pending,
                    createCheck({}),
                    createCheck({
                        name: 'docs',
                        state: CheckState.Neutral,
                    }),
                    createCheck({
                        name: 'Review Gate',
                        state: CheckState.Failure,
                    }),
                ],
                ignoredCheckNames: [
                    'Review Gate',
                ],
            }),
            {
                state: CheckState.Failure,
                counts: {
                    success: 1,
                    failure: 1,
                    pending: 1,
                    neutral: 1,
                },
                failing: [
                    failing,
                ],
                pending: [
                    pending,
                ],
                isDeduped: true,
            },
        );
    });
});

describe(rollUpCheckState.name, () => {
    itCases(rollUpCheckState, [
        {
            it: 'is pending until the check completes',
            input: {
                status: CiStatus.Running,
                conclusion: undefined,
            },
            expect: CheckState.Pending,
        },
        {
            it: 'is neutral when completed without a conclusion',
            input: {
                status: CiStatus.Completed,
                conclusion: undefined,
            },
            expect: CheckState.Neutral,
        },
        {
            it: 'fails when action is required',
            input: {
                status: CiStatus.Completed,
                conclusion: CiConclusion.ActionRequired,
            },
            expect: CheckState.Failure,
        },
        {
            it: 'is neutral when skipped',
            input: {
                status: CiStatus.Completed,
                conclusion: CiConclusion.Skipped,
            },
            expect: CheckState.Neutral,
        },
        {
            it: 'succeeds',
            input: {
                status: CiStatus.Completed,
                conclusion: CiConclusion.Success,
            },
            expect: CheckState.Success,
        },
    ]);
});

describe(summarizeCheckCounts.name, () => {
    itCases(
        (counts: Partial<typeof emptyCheckCounts>) => {
            return summarizeCheckCounts({
                ...emptyCheckCounts,
                ...counts,
            }).state;
        },
        [
            {
                it: 'prefers failure',
                input: {
                    failure: 1,
                    pending: 1,
                    success: 1,
                },
                expect: CheckState.Failure,
            },
            {
                it: 'prefers pending over success',
                input: {
                    pending: 1,
                    success: 1,
                },
                expect: CheckState.Pending,
            },
            {
                it: 'prefers success over neutral',
                input: {
                    success: 1,
                    neutral: 1,
                },
                expect: CheckState.Success,
            },
            {
                it: 'is neutral when only neutral checks exist',
                input: {
                    neutral: 1,
                },
                expect: CheckState.Neutral,
            },
            {
                it: 'is undefined without checks',
                input: {},
                expect: undefined,
            },
        ],
    );
    it('copies the counts and leaves the lists empty', () => {
        const counts = {
            ...emptyCheckCounts,
            failure: 4,
        };

        assert.deepEquals(summarizeCheckCounts(counts), {
            state: CheckState.Failure,
            counts,
            failing: [],
            pending: [],
            isDeduped: false,
        });
    });
});
