// cspell:words prrc

import {assert} from '@augment-vir/assert';
import {createArray, selectFrom} from '@augment-vir/common';
import {describe, it, itCases} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {CheckState} from '../../data/check-summary.js';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {PullRequestSort, PullRequestState} from '../../data/pull-request.js';
import {createGithubCheckRunNode, createGithubStatusContextNode} from './github-responses.mock.js';
import {
    countGithubChecks,
    createGithubSearchQuery,
    dedupeGithubChecks,
    GithubCheckConclusion,
    GithubCheckStatus,
    GithubStatusState,
    maxGithubSearchRepoCount,
} from './github-search.js';

function createRepo(index: number, host = 'github.com') {
    return {
        host,
        owner: `owner${index}`,
        name: `name${index}`,
    };
}

describe(createGithubSearchQuery.name, () => {
    itCases(createGithubSearchQuery, [
        {
            it: 'defaults to every pull request, newest first',
            input: {
                host: 'github.com',
            },
            expect: 'is:pr sort:created-desc',
        },
        {
            it: 'adds every qualifier',
            input: {
                host: 'github.com',
                state: PullRequestState.Closed,
                isReviewRequested: true,
                isReviewedByViewer: true,
                isInvolved: true,
                isAuthored: true,
                isDraft: false,
                hasAssignees: true,
                isArchivedExcluded: true,
                not: {
                    isAssigned: true,
                },
                repos: [
                    createRepo(1),
                    createRepo(2),
                ],
                createdAfter: createUtcFullDate('2026-10-01T00:00:00Z'),
                sort: PullRequestSort.UpdatedAscending,
            },
            expect: 'is:pr is:closed is:unmerged review-requested:@me reviewed-by:@me involves:@me author:@me draft:false assignee:* archived:false -assignee:@me repo:owner1/name1 repo:owner2/name2 created:>2026-10-01T00:00:00.000Z sort:updated-asc',
        },
        {
            it: 'adds the negated and assignee qualifiers that the first case leaves out',
            input: {
                host: 'github.com',
                isAssigned: true,
                isDraft: true,
                not: {
                    isAuthored: true,
                },
                excludedRepos: [
                    createRepo(3),
                ],
            },
            expect: 'is:pr assignee:@me draft:true -author:@me -repo:owner3/name3 sort:created-desc',
        },
        {
            it: 'negates review requests',
            input: {
                host: 'github.com',
                not: {
                    isReviewRequested: true,
                },
            },
            expect: 'is:pr -review-requested:@me sort:created-desc',
        },
        {
            it: 'matches only pull requests without assignees',
            input: {
                host: 'github.com',
                hasAssignees: false,
            },
            expect: 'is:pr no:assignee sort:created-desc',
        },
        {
            it: 'leaves out filters that are false',
            input: {
                host: 'github.com',
                isAuthored: false,
                isReviewedByViewer: false,
                isRequestedDirectly: false,
                isArchivedExcluded: false,
                not: {
                    isAssigned: false,
                    isAuthored: false,
                    isReviewRequested: false,
                },
            },
            expect: 'is:pr sort:created-desc',
        },
        {
            it: 'asks only for direct requests when requests are also asked for',
            input: {
                host: 'github.com',
                isReviewRequested: true,
                isRequestedDirectly: true,
            },
            expect: 'is:pr user-review-requested:@me sort:created-desc',
        },
        {
            it: 'leaves out has assignees when assigned to the viewer is asked for',
            input: {
                host: 'github.com',
                isAssigned: true,
                hasAssignees: true,
            },
            expect: 'is:pr assignee:@me sort:created-desc',
        },
        {
            it: 'matches nothing for authored and not authored',
            input: {
                host: 'github.com',
                isAuthored: true,
                not: {
                    isAuthored: true,
                },
            },
            expect: undefined,
        },
        {
            it: 'matches nothing for assigned and not assigned',
            input: {
                host: 'github.com',
                isAssigned: true,
                not: {
                    isAssigned: true,
                },
            },
            expect: undefined,
        },
        {
            it: 'matches nothing for review requested and not review requested',
            input: {
                host: 'github.com',
                isReviewRequested: true,
                not: {
                    isReviewRequested: true,
                },
            },
            expect: undefined,
        },
        {
            it: 'matches nothing for requested directly and not review requested',
            input: {
                host: 'github.com',
                isRequestedDirectly: true,
                not: {
                    isReviewRequested: true,
                },
            },
            expect: undefined,
        },
        {
            it: 'matches nothing for assigned and without assignees',
            input: {
                host: 'github.com',
                isAssigned: true,
                hasAssignees: false,
            },
            expect: undefined,
        },
        {
            it: 'drops repos on another host, matching the host case-insensitively',
            input: {
                host: 'GitHub.com',
                repos: [
                    createRepo(1, 'github.com'),
                    createRepo(2, 'ghe.example.com'),
                ],
            },
            expect: 'is:pr repo:owner1/name1 sort:created-desc',
        },
        {
            it: 'drops excluded repos on another host',
            input: {
                host: 'github.com',
                excludedRepos: [
                    createRepo(1, 'ghe.example.com'),
                    createRepo(2),
                ],
            },
            expect: 'is:pr -repo:owner2/name2 sort:created-desc',
        },
        {
            it: 'matches nothing when no repo is on the host',
            input: {
                host: 'github.com',
                repos: [
                    createRepo(1, 'ghe.example.com'),
                ],
            },
            expect: undefined,
        },
        {
            it: 'matches nothing when the repos are empty',
            input: {
                host: 'github.com',
                repos: [],
            },
            expect: undefined,
        },
        {
            it: 'takes excluded repos out of the repos, ignoring case',
            input: {
                host: 'github.com',
                repos: [
                    createRepo(1),
                    createRepo(2),
                ],
                excludedRepos: [
                    {
                        ...createRepo(1),
                        owner: 'OWNER1',
                    },
                    createRepo(3),
                ],
            },
            expect: 'is:pr repo:owner2/name2 sort:created-desc',
        },
        {
            it: 'matches nothing when every repo is excluded',
            input: {
                host: 'github.com',
                repos: [
                    createRepo(1),
                ],
                excludedRepos: [
                    createRepo(1),
                ],
            },
            expect: undefined,
        },
        {
            it: 'allows the most repos',
            input: {
                host: 'github.com',
                repos: createArray(maxGithubSearchRepoCount, createRepo),
            },
            expect: [
                'is:pr',
                ...createArray(maxGithubSearchRepoCount, (index) => {
                    return `repo:owner${index}/name${index}`;
                }),
                'sort:created-desc',
            ].join(' '),
        },
        {
            it: 'allows the most excluded repos',
            input: {
                host: 'github.com',
                excludedRepos: createArray(maxGithubSearchRepoCount, createRepo),
            },
            expect: [
                'is:pr',
                ...createArray(maxGithubSearchRepoCount, (index) => {
                    return `-repo:owner${index}/name${index}`;
                }),
                'sort:created-desc',
            ].join(' '),
        },
        {
            it: 'does not count excluded repos that repos already leave out',
            input: {
                host: 'github.com',
                repos: [
                    createRepo(1000),
                ],
                excludedRepos: createArray(maxGithubSearchRepoCount + 1, createRepo),
            },
            expect: 'is:pr repo:owner1000/name1000 sort:created-desc',
        },
        {
            it: 'does not count repos on another host toward the most',
            input: {
                host: 'github.com',
                excludedRepos: createArray(maxGithubSearchRepoCount + 1, (index) => {
                    return createRepo(index, 'ghe.example.com');
                }),
            },
            expect: 'is:pr sort:created-desc',
        },
    ]);
    it('rejects more repos than a search holds', () => {
        assert.throws(
            () => {
                return createGithubSearchQuery({
                    host: 'github.com',
                    repos: createArray(maxGithubSearchRepoCount + 1, createRepo),
                });
            },
            {
                matchMessage: `Cannot search ${maxGithubSearchRepoCount + 1} repos at once`,
            },
        );
    });
    it('rejects more excluded repos than a search holds', () => {
        assert.throws(
            () => {
                return createGithubSearchQuery({
                    host: 'github.com',
                    excludedRepos: createArray(maxGithubSearchRepoCount + 1, createRepo),
                });
            },
            {
                matchMessage: `Cannot search ${maxGithubSearchRepoCount + 1} repos at once`,
            },
        );
    });
});

describe(countGithubChecks.name, () => {
    it('totals check runs and statuses, counting unknown states as neutral', () => {
        assert.deepEquals(
            countGithubChecks({
                contexts: {
                    checkRunCountsByState: [
                        {
                            state: GithubCheckConclusion.Success,
                            count: 3,
                        },
                        {
                            state: GithubCheckConclusion.Cancelled,
                            count: 2,
                        },
                        {
                            state: GithubCheckStatus.Queued,
                            count: 1,
                        },
                        {
                            state: 'SOMETHING_NEW',
                            count: 1,
                        },
                    ],
                    statusContextCountsByState: [
                        {
                            state: GithubStatusState.Error,
                            count: 1,
                        },
                        {
                            state: 'SOMETHING_NEW',
                            count: 1,
                        },
                    ],
                },
            }),
            {
                success: 3,
                failure: 3,
                pending: 1,
                neutral: 2,
            },
        );
    });
});

describe(dedupeGithubChecks.name, () => {
    it('keeps the latest run of each check', () => {
        assert.deepEquals(
            dedupeGithubChecks([
                createGithubCheckRunNode({
                    conclusion: GithubCheckConclusion.Failure,
                    isRequired: true,
                }),
                createGithubCheckRunNode({
                    status: GithubCheckStatus.Queued,
                    conclusion: null,
                    startedAt: null,
                }),
                createGithubCheckRunNode({
                    startedAt: '2026-10-29T11:00:00Z',
                }),
                createGithubCheckRunNode({
                    name: 'test',
                    conclusion: null,
                    detailsUrl: null,
                    checkSuite: {
                        workflowRun: null,
                    },
                }),
                createGithubStatusContextNode({
                    createdAt: '2026-10-29T11:00:00Z',
                    state: GithubStatusState.Failure,
                }),
                createGithubStatusContextNode({
                    targetUrl: null,
                }),
            ]),
            [
                {
                    name: 'test',
                    workflowName: 'Tests',
                    isRequired: false,
                    state: CheckState.Pending,
                    status: CiStatus.Queued,
                    conclusion: undefined,
                    description: '',
                    url: 'https://github.com/example-owner/example-repo/actions/runs/1/job/1',
                    startedAt: undefined,
                    ciRunId: '40902013598',
                },
                {
                    name: 'test',
                    workflowName: undefined,
                    isRequired: false,
                    state: CheckState.Neutral,
                    status: CiStatus.Completed,
                    conclusion: undefined,
                    description: '',
                    url: '',
                    startedAt: createUtcFullDate('2026-10-29T10:00:00Z'),
                    ciRunId: undefined,
                },
                {
                    name: 'ci/external',
                    workflowName: undefined,
                    isRequired: false,
                    state: CheckState.Failure,
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Failure,
                    description: '',
                    url: 'https://ci.example.com/build/1',
                    startedAt: createUtcFullDate('2026-10-29T11:00:00Z'),
                    ciRunId: undefined,
                },
            ],
        );
    });
    it('maps commit statuses and check titles', () => {
        assert.deepEquals(
            dedupeGithubChecks([
                createGithubStatusContextNode({
                    context: 'ci/pending',
                    state: GithubStatusState.Pending,
                    description: 'Building.',
                }),
                createGithubCheckRunNode({
                    title: 'All good.',
                }),
            ]).map((entry) => {
                return selectFrom(entry, {
                    status: true,
                    conclusion: true,
                    description: true,
                });
            }),
            [
                {
                    status: CiStatus.Queued,
                    conclusion: undefined,
                    description: 'Building.',
                },
                {
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Success,
                    description: 'All good.',
                },
            ],
        );
    });
    it('keeps push and pull request runs of the same job apart', () => {
        assert.deepEquals(
            dedupeGithubChecks([
                createGithubCheckRunNode({
                    conclusion: GithubCheckConclusion.Failure,
                    checkSuite: {
                        workflowRun: {
                            databaseId: 1,
                            event: 'push',
                            workflow: {
                                name: 'Tests',
                            },
                        },
                    },
                }),
                createGithubCheckRunNode({
                    startedAt: '2026-10-29T11:00:00Z',
                }),
            ]).map((entry) => entry.state),
            [
                CheckState.Failure,
                CheckState.Success,
            ],
        );
    });
});
