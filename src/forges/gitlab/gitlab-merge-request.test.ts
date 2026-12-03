import {assert} from '@augment-vir/assert';
import {describe, it, itCases} from '@augment-vir/test';
import {CheckState} from '../../data/check-summary.js';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {MergeBlocker} from '../../data/merge-status.js';
import {
    GitlabJobStatus,
    mapGitlabCiOutcome,
    mapGitlabJobs,
    mapGitlabMergeStatus,
} from './gitlab-merge-request.js';
import {createGitlabJob} from './gitlab-responses.mock.js';

describe(mapGitlabJobs.name, () => {
    it('only lets a failed job that is allowed to fail pass as neutral', () => {
        assert.deepEquals(
            mapGitlabJobs([
                createGitlabJob({
                    status: GitlabJobStatus.Failed,
                    allow_failure: true,
                }),
                createGitlabJob({
                    status: GitlabJobStatus.Failed,
                }),
                createGitlabJob({
                    status: GitlabJobStatus.Success,
                    allow_failure: true,
                }),
            ]).map((check) => check.state),
            [
                CheckState.Neutral,
                CheckState.Failure,
                CheckState.Success,
            ],
        );
    });
    it('fails a blocking manual job and passes one that is allowed to fail', () => {
        assert.deepEquals(
            mapGitlabJobs([
                createGitlabJob({
                    status: GitlabJobStatus.Manual,
                }),
                createGitlabJob({
                    status: GitlabJobStatus.Manual,
                    allow_failure: true,
                }),
            ]).map((check) => check.state),
            [
                CheckState.Failure,
                CheckState.Neutral,
            ],
        );
    });
    it('fills in the CI fields', () => {
        assert.deepEquals(
            mapGitlabJobs([
                createGitlabJob({
                    status: GitlabJobStatus.Running,
                    started_at: null,
                }),
            ]).map((check) => {
                return {
                    status: check.status,
                    conclusion: check.conclusion,
                    startedAt: check.startedAt,
                    ciRunId: check.ciRunId,
                };
            }),
            [
                {
                    status: CiStatus.Running,
                    conclusion: undefined,
                    startedAt: undefined,
                    ciRunId: '700',
                },
            ],
        );
    });
    it('counts an unknown status as pending', () => {
        assert.deepEquals(
            mapGitlabJobs([
                createGitlabJob({
                    status: 'some-future-status',
                    allow_failure: true,
                }),
            ]).map((check) => check.state),
            [
                CheckState.Pending,
            ],
        );
    });
});

describe(mapGitlabCiOutcome.name, () => {
    const outcomes: ReadonlyArray<
        Readonly<
            [
                string,
                CiStatus,
                CiConclusion | undefined,
            ]
        >
    > = [
        [
            GitlabJobStatus.Created,
            CiStatus.Queued,
            undefined,
        ],
        [
            GitlabJobStatus.WaitingForResource,
            CiStatus.Queued,
            undefined,
        ],
        [
            GitlabJobStatus.Preparing,
            CiStatus.Queued,
            undefined,
        ],
        [
            GitlabJobStatus.Pending,
            CiStatus.Queued,
            undefined,
        ],
        [
            GitlabJobStatus.Scheduled,
            CiStatus.Queued,
            undefined,
        ],
        [
            'some-future-status',
            CiStatus.Queued,
            undefined,
        ],
        [
            GitlabJobStatus.Running,
            CiStatus.Running,
            undefined,
        ],
        [
            GitlabJobStatus.Canceling,
            CiStatus.Running,
            undefined,
        ],
        [
            GitlabJobStatus.Success,
            CiStatus.Completed,
            CiConclusion.Success,
        ],
        [
            GitlabJobStatus.Failed,
            CiStatus.Completed,
            CiConclusion.Failure,
        ],
        [
            GitlabJobStatus.Canceled,
            CiStatus.Completed,
            CiConclusion.Cancelled,
        ],
        [
            GitlabJobStatus.Skipped,
            CiStatus.Completed,
            CiConclusion.Skipped,
        ],
        [
            GitlabJobStatus.Manual,
            CiStatus.Completed,
            CiConclusion.ActionRequired,
        ],
    ];

    outcomes.forEach(
        ([
            status,
            expectedStatus,
            expectedConclusion,
        ]) => {
            it(`maps ${status}`, () => {
                assert.deepEquals(
                    mapGitlabCiOutcome({
                        status,
                    }),
                    {
                        status: expectedStatus,
                        conclusion: expectedConclusion,
                    },
                );
            });
        },
    );
    it('skips a manual job that is allowed to fail', () => {
        assert.deepEquals(
            mapGitlabCiOutcome({
                status: GitlabJobStatus.Manual,
                allow_failure: true,
            }),
            {
                status: CiStatus.Completed,
                conclusion: CiConclusion.Skipped,
            },
        );
    });
    it('makes an allowed failure neutral', () => {
        assert.deepEquals(
            mapGitlabCiOutcome({
                status: GitlabJobStatus.Failed,
                allow_failure: true,
            }),
            {
                status: CiStatus.Completed,
                conclusion: CiConclusion.Neutral,
            },
        );
    });
});

describe(mapGitlabMergeStatus.name, () => {
    itCases(mapGitlabMergeStatus, [
        {
            it: 'can merge when GitLab says so',
            input: {
                detailedMergeStatus: 'mergeable',
                failedCheckIdentifiers: [],
                pipelineStatus: 'SUCCESS',
            },
            expect: {
                canMerge: true,
                blockers: [],
            },
        },
        {
            it: 'is undetermined while GitLab checks',
            input: {
                detailedMergeStatus: 'checking',
                failedCheckIdentifiers: [],
                pipelineStatus: undefined,
            },
            expect: {
                canMerge: undefined,
                blockers: [],
            },
        },
        {
            it: 'adds every failed mergeability check to the detailed status',
            input: {
                detailedMergeStatus: 'draft_status',
                failedCheckIdentifiers: [
                    'draft_status',
                    'not_approved',
                    'discussions_not_resolved',
                    'title_regex',
                ],
                pipelineStatus: undefined,
            },
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.Reviews,
                    MergeBlocker.UnresolvedThreads,
                    MergeBlocker.Draft,
                    MergeBlocker.Policy,
                ],
            },
        },
        {
            it: 'tells a running pipeline from a failed one',
            input: {
                detailedMergeStatus: 'ci_must_pass',
                failedCheckIdentifiers: [
                    'ci_must_pass',
                ],
                pipelineStatus: 'RUNNING',
            },
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.ChecksPending,
                ],
            },
        },
        {
            it: 'counts a passing pipeline that must pass as a failed check',
            input: {
                detailedMergeStatus: 'ci_must_pass',
                failedCheckIdentifiers: [],
                pipelineStatus: 'SUCCESS',
            },
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.Checks,
                ],
            },
        },
        {
            it: 'reports a status GitLab adds later as unknown',
            input: {
                detailedMergeStatus: 'some_future_status',
                failedCheckIdentifiers: [],
                pipelineStatus: undefined,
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
