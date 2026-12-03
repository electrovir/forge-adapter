// cspell:words iids

import {assert, assertWrap} from '@augment-vir/assert';
import {createArray, selectFrom} from '@augment-vir/common';
import {describe, it, itCases} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {CheckState} from '../../data/check-summary.js';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {PullRequestInclude} from '../../data/pull-request-include.js';
import {ReviewGateState} from '../../data/review-gate.js';
import {
    createGitlabIncludeQuery,
    findGitlabIncludeParts,
    findGitlabMarkedReadyAt,
    gitlabIncludeBatchSize,
    GitlabIncludePart,
    mapGitlabDiffStats,
    mapGitlabIncludeJobs,
    mapGitlabRestApprovalFields,
    mapGitlabReviewGate,
    mapGitlabThreadCounts,
    packGitlabIncludeBatches,
    parseGitlabGlobalId,
} from './gitlab-include.js';
import {createGitlabIncludeNode, createGitlabUser} from './gitlab-responses.mock.js';

describe(findGitlabIncludeParts.name, () => {
    itCases(findGitlabIncludeParts, [
        {
            it: 'needs nothing for no includes',
            input: {
                selection: undefined,
                needsReviewers: false,
            },
            expect: [],
        },
        {
            it: 'needs nothing for an include read through REST',
            input: {
                selection: {
                    [PullRequestInclude.ReadyAt]: true,
                },
                needsReviewers: false,
            },
            expect: [],
        },
        {
            it: 'merges the parts of each include once',
            input: {
                selection: {
                    [PullRequestInclude.Checks]: true,
                    [PullRequestInclude.MergeStatus]: true,
                },
                needsReviewers: true,
            },
            expect: [
                GitlabIncludePart.Pipeline,
                GitlabIncludePart.Jobs,
                GitlabIncludePart.Mergeability,
                GitlabIncludePart.Reviewers,
            ],
        },
    ]);
});

describe(packGitlabIncludeBatches.name, () => {
    it('fills a batch with one project', () => {
        assert.deepEquals(
            packGitlabIncludeBatches(
                createArray(gitlabIncludeBatchSize + 1, () => {
                    return {
                        projectPath: 'example-owner/example-repo',
                    };
                }),
            ).map((batch) => batch.length),
            [
                gitlabIncludeBatchSize,
                1,
            ],
        );
    });
    it('costs more for each project', () => {
        assert.deepEquals(
            packGitlabIncludeBatches(
                [
                    'a',
                    'b',
                    'a',
                    'c',
                    'd',
                ].map((projectPath) => {
                    return {
                        projectPath,
                    };
                }),
            ).map((batch) => batch.map((mergeRequest) => mergeRequest.projectPath)),
            [
                [
                    'a',
                    'b',
                    'a',
                ],
                [
                    'c',
                    'd',
                ],
            ],
        );
    });
});

describe(createGitlabIncludeQuery.name, () => {
    it('queries each project once with its own iids', () => {
        assert.deepEquals(
            createGitlabIncludeQuery({
                mergeRequests: [
                    {
                        projectPath: 'owner/one',
                        iid: 1,
                    },
                    {
                        projectPath: 'owner/two',
                        iid: 2,
                    },
                    {
                        projectPath: 'owner/one',
                        iid: 3,
                    },
                ],
                parts: [
                    GitlabIncludePart.Threads,
                    GitlabIncludePart.Pipeline,
                ],
            }),
            {
                query: [
                    'query ($p0: ID!, $p0Iids: [String!], $p1: ID!, $p1Iids: [String!]) {',
                    'p0: project(fullPath: $p0) { mergeRequests(iids: $p0Iids, first: 2) { nodes { iid resolvedDiscussionsCount resolvableDiscussionsCount headPipeline { id status project { fullPath }  } } } }',
                    'p1: project(fullPath: $p1) { mergeRequests(iids: $p1Iids, first: 1) { nodes { iid resolvedDiscussionsCount resolvableDiscussionsCount headPipeline { id status project { fullPath }  } } } }',
                    '}',
                ].join('\n'),
                variables: {
                    p0: 'owner/one',
                    p0Iids: [
                        '1',
                        '3',
                    ],
                    p1: 'owner/two',
                    p1Iids: [
                        '2',
                    ],
                },
                aliases: [
                    {
                        alias: 'p0',
                        projectPath: 'owner/one',
                        iids: [
                            '1',
                            '3',
                        ],
                    },
                    {
                        alias: 'p1',
                        projectPath: 'owner/two',
                        iids: [
                            '2',
                        ],
                    },
                ],
            },
        );
    });
});

describe(parseGitlabGlobalId.name, () => {
    it('reads the REST id', () => {
        assert.strictEquals(parseGitlabGlobalId('gid://gitlab/Ci::Pipeline/77'), 77);
    });
});

describe(mapGitlabIncludeJobs.name, () => {
    const pipeline = createGitlabIncludeNode().headPipeline;

    it('converts jobs to checks', () => {
        assert.deepEquals(
            mapGitlabIncludeJobs({
                pipeline,
                origin: 'https://gitlab.example.com',
            }),
            [
                {
                    name: 'test',
                    workflowName: undefined,
                    isRequired: false,
                    state: CheckState.Success,
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Success,
                    description: '',
                    url: 'https://gitlab.example.com/example-owner/example-repo/-/jobs/900',
                    startedAt: createUtcFullDate('2026-10-31T12:01:00.000Z'),
                    ciRunId: '77',
                },
            ],
        );
    });
    it('fills in missing job fields', () => {
        assert.deepEquals(
            mapGitlabIncludeJobs({
                pipeline: {
                    ...assertWrap.isDefined(pipeline),
                    jobs: {
                        pageInfo: {
                            hasNextPage: false,
                        },
                        nodes: [
                            {
                                name: null,
                                status: null,
                                allowFailure: true,
                                webPath: null,
                                startedAt: null,
                            },
                        ],
                    },
                },
                origin: 'https://gitlab.example.com',
            }),
            [
                {
                    name: '',
                    workflowName: undefined,
                    isRequired: false,
                    state: CheckState.Pending,
                    status: CiStatus.Queued,
                    conclusion: undefined,
                    description: '',
                    url: '',
                    startedAt: undefined,
                    ciRunId: '77',
                },
            ],
        );
    });
    it('has no checks without a pipeline or readable jobs', () => {
        assert.deepEquals(
            [
                mapGitlabIncludeJobs({
                    pipeline: null,
                    origin: 'https://gitlab.example.com',
                }),
                mapGitlabIncludeJobs({
                    pipeline: {
                        ...assertWrap.isDefined(pipeline),
                        jobs: null,
                    },
                    origin: 'https://gitlab.example.com',
                }),
            ],
            [
                [],
                [],
            ],
        );
    });
    it('gives up when the jobs span more than one page', () => {
        assert.isUndefined(
            mapGitlabIncludeJobs({
                pipeline: {
                    ...assertWrap.isDefined(pipeline),
                    jobs: {
                        pageInfo: {
                            hasNextPage: true,
                        },
                        nodes: [],
                    },
                },
                origin: 'https://gitlab.example.com',
            }),
        );
    });
});

describe(mapGitlabReviewGate.name, () => {
    itCases(mapGitlabReviewGate, [
        {
            it: 'counts approvals from what is left',
            input: createGitlabIncludeNode({
                approvalsRequired: 2,
                approvalsLeft: 1,
                mergeabilityChecks: [
                    {
                        identifier: 'REQUESTED_CHANGES',
                        status: 'FAILED',
                    },
                ],
            }),
            expect: {
                state: ReviewGateState.ChangesRequested,
                approvalsRequired: 2,
                approvalsLeft: 1,
            },
        },
        {
            it: 'knows no counts without the approval fields',
            input: createGitlabIncludeNode({
                approvalsRequired: undefined,
                approvalsLeft: undefined,
                mergeabilityChecks: undefined,
            }),
            expect: {
                state: undefined,
                approvalsRequired: undefined,
                approvalsLeft: undefined,
            },
        },
    ]);
});

describe(findGitlabMarkedReadyAt.name, () => {
    const readyNote = {
        system: true,
        body: 'marked this merge request as **ready**',
        author: createGitlabUser({
            username: 'author-user',
        }),
        created_at: '2026-11-01T10:00:00.000Z',
    };

    it('finds the latest ready note', () => {
        assert.deepEquals(
            findGitlabMarkedReadyAt([
                {
                    ...readyNote,
                    created_at: '2026-11-03T10:00:00.000Z',
                },
                readyNote,
                {
                    ...readyNote,
                    body: 'marked this merge request as **draft**',
                    created_at: '2026-11-04T10:00:00.000Z',
                },
                {
                    ...readyNote,
                    system: false,
                    created_at: '2026-11-05T10:00:00.000Z',
                },
            ]),
            createUtcFullDate('2026-11-03T10:00:00.000Z'),
        );
    });
    it('is undefined for a merge request never marked ready', () => {
        assert.isUndefined(findGitlabMarkedReadyAt([]));
    });
});

describe(mapGitlabThreadCounts.name, () => {
    itCases(mapGitlabThreadCounts, [
        {
            it: 'reads the counts',
            input: createGitlabIncludeNode(),
            expect: {
                resolved: 1,
                total: 2,
            },
        },
        {
            it: 'counts missing counts as zero',
            input: createGitlabIncludeNode({
                resolvedDiscussionsCount: null,
                resolvableDiscussionsCount: null,
            }),
            expect: {
                resolved: 0,
                total: 0,
            },
        },
    ]);
});

describe(mapGitlabDiffStats.name, () => {
    itCases(mapGitlabDiffStats, [
        {
            it: 'reads the diff stats',
            input: createGitlabIncludeNode(),
            expect: {
                diffStats: {
                    additions: 10,
                    deletions: 4,
                    changedFiles: 2,
                },
                commitCount: 3,
            },
        },
        {
            it: 'is undefined before GitLab computes the diff',
            input: createGitlabIncludeNode({
                diffStatsSummary: null,
                commitCount: null,
            }),
            expect: {
                diffStats: undefined,
                commitCount: undefined,
            },
        },
    ]);
});

describe(mapGitlabRestApprovalFields.name, () => {
    it('maps REST approvals to the GraphQL approval fields', () => {
        assert.deepEquals(
            mapGitlabRestApprovalFields({
                approved_by: [
                    {
                        user: createGitlabUser({
                            username: 'approver',
                            bot: true,
                        }),
                        approved_at: '2026-11-01T10:00:00Z',
                    },
                    {
                        user: createGitlabUser({
                            username: 'no-avatar',
                            avatar_url: undefined,
                        }),
                        approved_at: '2026-11-01T10:00:00Z',
                    },
                ],
                approvals_required: 1,
                approvals_left: undefined,
            }).approvedBy.nodes.map(({username, bot}) => {
                return {
                    username,
                    bot,
                };
            }),
            [
                {
                    username: 'approver',
                    bot: true,
                },
                {
                    username: 'no-avatar',
                    bot: false,
                },
            ],
        );
    });
    it('keeps missing counts unknown', () => {
        assert.deepEquals(
            selectFrom(
                mapGitlabRestApprovalFields({
                    approved_by: [],
                    approvals_required: undefined,
                    approvals_left: undefined,
                }),
                {
                    approvalsRequired: true,
                    approvalsLeft: true,
                },
            ),
            {
                approvalsRequired: undefined,
                approvalsLeft: undefined,
            },
        );
    });
});
