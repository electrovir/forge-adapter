import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {forgeUserShape} from '../data/forge-user.js';
import {pullRequestShape, type PullRequest} from '../data/pull-request.js';
import {filterPullRequests, type PullRequestFilters} from './filter-pull-requests.js';

const viewer = {
    ...forgeUserShape.default,
    username: 'Viewer',
};
const otherUser = {
    ...forgeUserShape.default,
    username: 'other',
};
const repo = {
    host: 'gitea.com',
    owner: 'example-owner',
    name: 'example-repo',
};
const otherRepo = {
    ...repo,
    name: 'other-repo',
};

function createPullRequest(number: number, overrides: Partial<PullRequest>): PullRequest {
    return {
        ...pullRequestShape.default,
        number,
        author: otherUser,
        baseRepo: repo,
        ...overrides,
    };
}

const pullRequests = [
    createPullRequest(1, {
        author: {
            ...viewer,
            username: 'viewer',
        },
    }),
    createPullRequest(2, {
        assignees: [
            viewer,
        ],
        isDraft: true,
    }),
    createPullRequest(3, {
        baseRepo: {
            ...otherRepo,
            owner: 'EXAMPLE-OWNER',
        },
        author: undefined,
    }),
];

function filterNumbers(filters: Readonly<PullRequestFilters>) {
    return filterPullRequests({
        pullRequests,
        filters,
        viewer,
    }).map((pullRequest) => pullRequest.number);
}

describe(filterPullRequests.name, () => {
    it('keeps everything without filters', () => {
        assert.deepEquals(
            filterNumbers({}),
            [
                1,
                2,
                3,
            ],
        );
    });
    it('applies each filter', () => {
        assert.deepEquals(
            [
                filterNumbers({
                    isAuthored: true,
                }),
                filterNumbers({
                    isAssigned: true,
                }),
                filterNumbers({
                    not: {
                        isAuthored: true,
                        isAssigned: true,
                    },
                }),
                filterNumbers({
                    isDraft: false,
                }),
                filterNumbers({
                    isDraft: true,
                }),
                filterNumbers({
                    not: {
                        isAuthored: true,
                    },
                }),
                filterNumbers({
                    not: {
                        isAssigned: true,
                    },
                }),
                filterNumbers({
                    hasAssignees: true,
                }),
                filterNumbers({
                    hasAssignees: false,
                }),
                filterNumbers({
                    repos: [
                        otherRepo,
                    ],
                }),
                filterNumbers({
                    excludedRepos: [
                        otherRepo,
                    ],
                }),
            ],
            [
                [
                    1,
                ],
                [
                    2,
                ],
                [
                    3,
                ],
                [
                    1,
                    3,
                ],
                [
                    2,
                ],
                [
                    2,
                    3,
                ],
                [
                    1,
                    3,
                ],
                [
                    2,
                ],
                [
                    1,
                    3,
                ],
                [
                    3,
                ],
                [
                    1,
                    2,
                ],
            ],
        );
    });
});
