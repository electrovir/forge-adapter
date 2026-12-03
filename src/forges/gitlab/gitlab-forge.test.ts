// cspell:words commitish unresolves thumbsup fbeta fexample iids fother unreviewed fmissing

import {assert, assertWrap, waitUntil} from '@augment-vir/assert';
import {
    arrayToObject,
    createArray,
    ensureArray,
    getObjectTypedKeys,
    HttpMethod,
    HttpStatus,
    removeDuplicates,
    selectFrom,
    wait,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate, getNowInUtcTimezone, toUtcIsoString, type AnyDuration} from 'date-vir';
import {
    assertWrapValidShape,
    defineShape,
    optionalShape,
    recordShape,
    unionShape,
    unknownShape,
} from 'object-shape-tester';
import {AuthType} from '../../auth/auth.js';
import {AuthorRole} from '../../data/author-role.js';
import {ChangedFileStatus} from '../../data/changed-file.js';
import {CheckState} from '../../data/check-summary.js';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {ForgeCapability} from '../../data/forge-capability.js';
import {ForgeType} from '../../data/forge-type.js';
import {ItemInclude, type ReviewThreadWithAnyIncludes} from '../../data/item-include.js';
import {MergeMethod} from '../../data/merge-method.js';
import {MergeBlocker} from '../../data/merge-status.js';
import {PullRequestInclude} from '../../data/pull-request-include.js';
import {PullRequestSort, PullRequestState, type PullRequest} from '../../data/pull-request.js';
import {Reaction} from '../../data/reaction.js';
import {ReviewGateState} from '../../data/review-gate.js';
import {type ThreadCounts} from '../../data/review-thread.js';
import {ReviewState, ReviewVerdict} from '../../data/review.js';
import {ViewerReviewAction} from '../../data/viewer-review-status.js';
import {ApprovalRefusedError} from '../../errors/approval-refused.error.js';
import {ForgeAuthError} from '../../errors/forge-auth.error.js';
import {ForgeHttpError} from '../../errors/forge-http.error.js';
import {GitlabGraphqlError} from '../../errors/gitlab-graphql.error.js';
import {MergeBlockedError} from '../../errors/merge-blocked.error.js';
import {UnsupportedForgeOperationError} from '../../errors/unsupported-forge-operation.error.js';
import {type SearchPullRequestsParams} from '../../forge/git-forge.js';
import {
    createRoutedFetch,
    type MockRequest,
    type MockRouteHandler,
} from '../../http/routed-fetch.mock.js';
import {createSpacedFetch} from '../../http/spaced-fetch.mock.js';
import {readTestRepos} from '../../node/test-repos.mock.js';
import {GitlabForge} from './gitlab-forge.js';
import {type GitlabIncludeNode} from './gitlab-include.js';
import {GitlabMergeRequestState} from './gitlab-merge-request.js';
import {
    createGitlabAwardEmoji,
    createGitlabDiffVersion,
    createGitlabDiscussion,
    createGitlabDraftNote,
    createGitlabGraphqlReviewer,
    createGitlabGraphqlUser,
    createGitlabIncludeNode,
    createGitlabJob,
    createGitlabMergeRequest,
    createGitlabMergeRequestDetails,
    createGitlabNote,
    createGitlabPipeline,
    createGitlabRelease,
    createGitlabReviewer,
    createGitlabSingleMergeRequest,
    createGitlabUser,
} from './gitlab-responses.mock.js';
import {
    gitlabDiscussionShape,
    gitlabEmojiNames,
    isGitlabThread,
    mapGitlabReviewThreads,
} from './gitlab-review-thread.js';
import {gitlabPendingReviewId, GitlabReviewerState} from './gitlab-review.js';

const projectPrefix = '/api/v4/projects/example-owner%2Fexample-repo';
const exampleRepo = {
    host: 'gitlab.example.com',
    owner: 'example-owner',
    name: 'example-repo',
};
const mergeRequestPrefix = 'merge_requests/5';
const mergeRequestUrl = 'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/5';

/**
 * A fake `fetch` that answers by method and path instead of by call order, since many GitLab calls
 * run concurrently. Paths without a leading `/` are relative to the example project. Paths with one
 * are relative to `/api/v4`, except the project itself, which is `/project`.
 */
function createForge(
    routes: Readonly<Record<string, MockRouteHandler>>,
    extraParams: Readonly<{timeout?: AnyDuration}> = {},
) {
    const {requests, fetch} = createRoutedFetch(({method, url}) => {
        /** `URL` keeps `%2F` encoded in `pathname`, which is what GitLab needs. */
        const path =
            url.pathname === projectPrefix
                ? '/project'
                : url.pathname.startsWith(`${projectPrefix}/`)
                  ? url.pathname.slice(projectPrefix.length + 1)
                  : url.pathname.replace('/api/v4', '');
        return routes[`${method} ${path}`];
    });

    return {
        requests,
        forge: new GitlabForge({
            repo: {
                host: 'gitlab.example.com',
                owner: 'example-owner',
                name: 'example-repo',
            },
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
            fetch,
            ...extraParams,
        }),
    };
}

/** Responds with `body`, and with GitLab's next page header when `nextPage` is set. */
function respond(body: unknown, nextPage?: number) {
    return () => {
        return Response.json(body, {
            headers: {
                'x-next-page': nextPage == undefined ? '' : String(nextPage),
            },
        });
    };
}

function respondStatus(status: number, body: unknown = {}) {
    return () => {
        return Response.json(body, {
            status,
        });
    };
}

function respondNoContent() {
    return new Response(undefined, {
        status: 204,
    });
}

const viewerRoute = {
    'GET /user': respond(
        createGitlabUser({
            id: 100,
            username: 'viewer-user',
        }),
    ),
    /** Review requests read their "requested review from" notes from here. */
    [`GET ${mergeRequestPrefix}/notes`]: respond([]),
};

/** Routes that every review read of a merge request needs, with nothing in them. */
function createGitlabReviewRoutes(prefix: string) {
    return {
        [`GET ${prefix}/reviewers`]: respond([]),
        [`GET ${prefix}/approvals`]: respond({
            approved_by: [],
        }),
        [`GET ${prefix}/draft_notes`]: respond([]),
    };
}

const emptyReviewRoutes = createGitlabReviewRoutes(mergeRequestPrefix);

const diffVersionRoutes = {
    [`GET ${mergeRequestPrefix}/versions`]: respond([
        createGitlabDiffVersion(),
        createGitlabDiffVersion({
            id: 400,
            head_commit_sha: '3333333333333333333333333333333333333333',
        }),
    ]),
    [`GET ${mergeRequestPrefix}/versions/401`]: respond({
        diffs: [
            {
                old_path: 'src/old-index.ts',
                new_path: 'src/index.ts',
                diff: '@@ -1,3 +1,4 @@\n one\n+two\n three\n four\n',
            },
        ],
    }),
};

const userIdsBodyShape = defineShape({
    assignee_ids: optionalShape([0], {
        alsoUndefined: true,
    }),
    reviewer_ids: optionalShape([0], {
        alsoUndefined: true,
    }),
});

const graphqlBodyShape = defineShape({
    variables: {
        after: optionalShape('', {
            alsoUndefined: true,
        }),
    },
});

const includeQueryBodyShape = defineShape({
    query: '',
    variables: recordShape({
        keys: '',
        values: unionShape('', [
            '',
        ]),
    }),
});

function isIncludeQuery(body: unknown) {
    return assertWrapValidShape(
        body,
        defineShape({
            query: '',
        }),
    ).query.includes('mergeRequests(iids:');
}

/**
 * Answers the include query with a {@link createGitlabIncludeNode} for each merge request it asks
 * for, with `createNode`'s overrides, and sends any other GraphQL query to `otherQueryHandler`.
 */
function respondIncludeQuery(
    createNode: (iid: string) => Partial<GitlabIncludeNode> = () => {
        return {};
    },
    otherQueryHandler?: MockRouteHandler,
): MockRouteHandler {
    return (url, body) => {
        if (!isIncludeQuery(body)) {
            return assertWrap.isDefined(otherQueryHandler)(url, body);
        }

        const {variables} = assertWrapValidShape(body, includeQueryBodyShape);

        return respond({
            data: arrayToObject(
                getObjectTypedKeys(variables).filter((key) => !key.endsWith('Iids')),
                (alias) => {
                    return {
                        key: alias,
                        value: {
                            mergeRequests: {
                                nodes: ensureArray(
                                    assertWrap.isDefined(variables[`${alias}Iids`]),
                                ).map((iid) => {
                                    return createGitlabIncludeNode({
                                        iid,
                                        ...createNode(iid),
                                    });
                                }),
                            },
                        },
                    };
                },
            ),
        })();
    };
}

/** A page of the GraphQL reactions query's response, in the same structure as GitLab's. */
function createGitlabNoteAwardsData({
    hasNextPage,
    hasMoreNotes,
    notes,
}: Readonly<{
    hasNextPage: boolean;
    /** Whether the thread has notes past this page. */
    hasMoreNotes?: boolean | undefined;
    notes: ReadonlyArray<{
        id: string;
        /** Whether the note has reactions past this page. */
        hasMoreAwards?: boolean | undefined;
        awardEmoji: ReadonlyArray<{
            name: string;
            user: {
                username: string;
            };
        }>;
    }>;
}>) {
    return {
        data: {
            project: {
                mergeRequest: {
                    discussions: {
                        pageInfo: {
                            hasNextPage,
                            endCursor: hasNextPage ? 'next-cursor' : null,
                        },
                        nodes: [
                            {
                                notes: {
                                    pageInfo: {
                                        hasNextPage: !!hasMoreNotes,
                                    },
                                    nodes: notes.map((note) => {
                                        return {
                                            id: note.id,
                                            awardEmoji: {
                                                pageInfo: {
                                                    hasNextPage: !!note.hasMoreAwards,
                                                },
                                                nodes: note.awardEmoji.map((award) => {
                                                    return {
                                                        ...award,
                                                        user: {
                                                            name: 'Example User',
                                                            avatarUrl: null,
                                                            webUrl: `https://gitlab.example.com/${award.user.username}`,
                                                            bot: false,
                                                            ...award.user,
                                                        },
                                                    };
                                                }),
                                            },
                                        };
                                    }),
                                },
                            },
                        ],
                    },
                },
            },
        },
    };
}

describe(GitlabForge.name, () => {
    it('defaults to gitlab.com and reports its capabilities', async () => {
        const forge = new GitlabForge({
            repo: {
                owner: 'example-group/example-subgroup',
                name: 'example-repo',
            },
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
        });

        assert.deepEquals(
            {
                forgeType: forge.forgeType,
                repo: forge.repo,
                capabilities: await forge.getCapabilities(),
            },
            {
                forgeType: ForgeType.Gitlab,
                repo: {
                    host: 'gitlab.com',
                    owner: 'example-group/example-subgroup',
                    name: 'example-repo',
                },
                capabilities: {
                    [ForgeCapability.AddPendingReviewComments]: true,
                    [ForgeCapability.MarkFilesViewed]: false,
                    [ForgeCapability.ReplyToThread]: true,
                    [ForgeCapability.SetThreadResolved]: true,
                    [ForgeCapability.SetReaction]: true,
                    [ForgeCapability.FileReviewComments]: true,
                    [ForgeCapability.FastForwardMerge]: true,
                    [ForgeCapability.RebaseMerge]: false,
                    [ForgeCapability.TeamReviewRequests]: false,
                    [ForgeCapability.ReleaseDraftsAndPrereleases]: false,
                    [ForgeCapability.SetReleaseLatest]: false,
                    [ForgeCapability.ReleaseAssets]: false,
                    [ForgeCapability.CiRuns]: true,
                    [ForgeCapability.DeleteCiRun]: true,
                    [ForgeCapability.RerunFailedJobs]: true,
                    [ForgeCapability.CiJobLogs]: true,
                },
            },
        );
    });
    it('sends the token and caches the current user', async () => {
        const {forge, requests} = createForge(viewerRoute);

        await forge.getCurrentUser();
        await forge
            .forRepo({
                host: 'gitlab.example.com',
                owner: 'other-owner',
                name: 'other-repo',
            })
            .getCurrentUser();

        assert.deepEquals(
            {
                user: await forge.getCurrentUser(),
                requests: requests.map((request) => {
                    return {
                        href: request.url.href,
                        authorization: request.authorization,
                    };
                }),
            },
            {
                user: {
                    username: 'viewer-user',
                    displayName: 'Example User',
                    avatarUrl: 'https://gitlab.example.com/uploads/avatar.png',
                    profileUrl: 'https://gitlab.example.com/example-user',
                    isBot: false,
                },
                requests: [
                    {
                        href: 'https://gitlab.example.com/api/v4/user',
                        authorization: 'Bearer fake-token',
                    },
                ],
            },
        );
    });
    it('gets a merge request by number', async () => {
        const {forge} = createForge({
            [`GET ${mergeRequestPrefix}`]: respond(
                createGitlabSingleMergeRequest({
                    description: null,
                    sha: null,
                    state: 'some-future-state',
                    author: createGitlabUser({
                        avatar_url: null,
                        bot: undefined,
                    }),
                    diff_refs: null,
                }),
            ),
        });

        assert.deepEquals(
            await forge.getPullRequest({
                number: 5,
            }),
            {
                number: 5,
                url: mergeRequestUrl,
                title: 'Add a feature',
                body: '',
                author: {
                    username: 'example-user',
                    displayName: 'Example User',
                    avatarUrl: '',
                    profileUrl: 'https://gitlab.example.com/example-user',
                    isBot: false,
                },
                state: PullRequestState.Open,
                assignees: [],
                labels: [],
                baseRepo: exampleRepo,
                headRepo: exampleRepo,
                baseBranch: 'main',
                headBranch: 'feature',
                headSha: '',
                baseSha: undefined,
                mergeBaseSha: undefined,
                headRef: 'merge-requests/5/head',
                isDraft: false,
                isCrossRepository: false,
                createdAt: createUtcFullDate('2026-10-28T22:13:29.106Z'),
                updatedAt: createUtcFullDate('2026-10-29T08:00:00.000Z'),
                closedAt: undefined,
                mergedAt: undefined,
                mergedBy: undefined,
            },
        );
    });
    it("reads a merged fork merge request's labels, fork, and merger", async () => {
        const {forge, requests} = createForge({
            [`GET ${mergeRequestPrefix}`]: respond(
                createGitlabSingleMergeRequest({
                    state: GitlabMergeRequestState.Merged,
                    source_project_id: 11,
                    labels: [
                        'bug',
                        'docs',
                    ],
                    assignees: [
                        createGitlabUser({
                            username: 'renovate-bot',
                            name: 'Renovate Bot',
                            bot: true,
                        }),
                    ],
                    merged_at: '2026-10-30T12:00:00.000Z',
                    merge_user: createGitlabUser({
                        username: 'merger-user',
                        name: 'Merger User',
                    }),
                }),
            ),
            'GET merge_requests': respond([
                createGitlabMergeRequest({
                    labels: [
                        {
                            name: 'bug',
                            color: '#D73A4A',
                        },
                        {
                            name: 'docs',
                            color: '0af',
                        },
                    ],
                }),
            ]),
            'GET /projects/11': respond({
                path: 'example-fork',
                namespace: {
                    full_path: 'fork-group/fork-subgroup',
                },
            }),
        });

        assert.deepEquals(
            {
                pullRequest: selectFrom(
                    assertWrap.isDefined(
                        await forge.getPullRequest({
                            number: 5,
                        }),
                    ),
                    {
                        assignees: true,
                        labels: true,
                        baseRepo: true,
                        headRepo: true,
                        baseSha: true,
                        mergeBaseSha: true,
                        isCrossRepository: true,
                        closedAt: true,
                        mergedAt: true,
                        mergedBy: {
                            username: true,
                            displayName: true,
                        },
                    },
                ),
                labelSearch: requests.find((request) => {
                    return request.url.pathname.endsWith('/merge_requests');
                })?.url.search,
            },
            {
                pullRequest: {
                    assignees: [
                        {
                            username: 'renovate-bot',
                            displayName: '',
                            avatarUrl: 'https://gitlab.example.com/uploads/avatar.png',
                            profileUrl: 'https://gitlab.example.com/example-user',
                            isBot: true,
                        },
                    ],
                    labels: [
                        {
                            name: 'bug',
                            color: '#d73a4a',
                        },
                        {
                            name: 'docs',
                            color: '#00aaff',
                        },
                    ],
                    baseRepo: exampleRepo,
                    headRepo: {
                        host: 'gitlab.example.com',
                        owner: 'fork-group/fork-subgroup',
                        name: 'example-fork',
                    },
                    baseSha: '2222222222222222222222222222222222222222',
                    mergeBaseSha: '1111111111111111111111111111111111111111',
                    isCrossRepository: true,
                    closedAt: createUtcFullDate('2026-10-30T12:00:00.000Z'),
                    mergedAt: createUtcFullDate('2026-10-30T12:00:00.000Z'),
                    mergedBy: {
                        username: 'merger-user',
                        displayName: 'Merger User',
                    },
                },
                labelSearch: '?iids%5B%5D=5&with_labels_details=true',
            },
        );
    });
    it('has no labels when the merge request is gone by the time its labels are read', async () => {
        const {forge} = createForge({
            [`GET ${mergeRequestPrefix}`]: respond(
                createGitlabSingleMergeRequest({
                    labels: [
                        'bug',
                    ],
                }),
            ),
            'GET merge_requests': respond([]),
        });

        assert.deepEquals(
            assertWrap.isDefined(
                await forge.getPullRequest({
                    number: 5,
                }),
            ).labels,
            [],
        );
    });
    it('leaves out the head repo of a deleted or hidden fork', async () => {
        const {forge} = createForge({
            [`GET ${mergeRequestPrefix}`]: respond(
                createGitlabSingleMergeRequest({
                    state: GitlabMergeRequestState.Closed,
                    source_project_id: 11,
                    closed_at: '2026-10-30T12:00:00.000Z',
                    merged_at: '2026-10-30T13:00:00.000Z',
                    merge_user: createGitlabUser(),
                }),
            ),
            'GET merge_requests/6': respond(
                createGitlabSingleMergeRequest({
                    iid: 6,
                    source_project_id: null,
                }),
            ),
            'GET /projects/11': respondStatus(404),
        });

        assert.deepEquals(
            await Promise.all(
                [
                    5,
                    6,
                ].map(async (number) => {
                    return selectFrom(
                        assertWrap.isDefined(
                            await forge.getPullRequest({
                                number,
                            }),
                        ),
                        {
                            headRepo: true,
                            isCrossRepository: true,
                            closedAt: true,
                            mergedBy: true,
                        },
                    );
                }),
            ),
            [
                {
                    headRepo: undefined,
                    isCrossRepository: true,
                    closedAt: createUtcFullDate('2026-10-30T12:00:00.000Z'),
                    mergedBy: undefined,
                },
                {
                    headRepo: undefined,
                    isCrossRepository: true,
                    closedAt: undefined,
                    mergedBy: undefined,
                },
            ],
        );
    });
    it('returns undefined for a missing merge request and rethrows other errors', async () => {
        const {forge} = createForge({
            [`GET ${mergeRequestPrefix}`]: respondStatus(404),
            'GET merge_requests/6': respondStatus(400),
        });

        assert.isUndefined(
            await forge.getPullRequest({
                number: 5,
            }),
        );
        await assert.throws(
            forge.getPullRequest({
                number: 6,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('prefers an open merge request for a head branch', async () => {
        const {forge, requests} = createForge({
            'GET merge_requests'(url) {
                return respond(
                    url.search.includes('state=opened')
                        ? [
                              createGitlabMergeRequest({
                                  state: GitlabMergeRequestState.Locked,
                              }),
                          ]
                        : [
                              createGitlabMergeRequest({
                                  iid: 4,
                                  state: GitlabMergeRequestState.Merged,
                              }),
                          ],
                )();
            },
        });

        assert.deepEquals(
            {
                number: (
                    await forge.getPullRequest({
                        headBranch: 'feature',
                    })
                )?.number,
                searches: requests.map((request) => request.url.search),
            },
            {
                number: 5,
                searches: [
                    '?state=opened&source_branch=feature&order_by=created_at&sort=desc&with_labels_details=true&page=1&per_page=100',
                ],
            },
        );
    });
    it('falls back to the newest merge request in any state for a head branch', async () => {
        const {forge, requests} = createForge({
            'GET merge_requests'(url) {
                return respond(
                    url.search.includes('state=opened')
                        ? []
                        : [
                              createGitlabMergeRequest({
                                  state: GitlabMergeRequestState.Closed,
                              }),
                          ],
                )();
            },
        });

        assert.deepEquals(
            {
                state: (
                    await forge.getPullRequest({
                        headBranch: 'feature',
                    })
                )?.state,
                requestCount: requests.length,
            },
            {
                state: PullRequestState.Closed,
                requestCount: 2,
            },
        );
    });
    it('rejects marking files viewed', async () => {
        await assert.throws(
            createForge({}).forge.markFilesViewed({
                pullRequestNumber: 5,
                paths: [
                    'src/index.ts',
                ],
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
    });
});

describe(`${GitlabForge.name} getRepo`, () => {
    function createProject(
        overrides: Readonly<{
            default_branch: string | null;
            visibility: string;
            squash_option: string;
            avatar_url: string | null;
        }>,
    ) {
        return {
            default_branch: overrides.default_branch,
            web_url: 'https://gitlab.example.com/example-owner/example-repo',
            archived: false,
            visibility: overrides.visibility,
            squash_option: overrides.squash_option,
            namespace: {
                full_path: 'example-owner',
                name: 'Example Owner',
                avatar_url: overrides.avatar_url,
                web_url: 'https://gitlab.example.com/example-owner',
            },
        };
    }

    it('reads the project and which merge methods its squash setting allows', async () => {
        const projects = [
            createProject({
                default_branch: 'main',
                visibility: 'public',
                squash_option: 'default_off',
                avatar_url: '/uploads/-/system/group/avatar/1/avatar.png',
            }),
            createProject({
                default_branch: null,
                visibility: 'internal',
                squash_option: 'always',
                avatar_url: 'https://secure.gravatar.com/avatar/1',
            }),
            createProject({
                default_branch: 'main',
                visibility: 'private',
                squash_option: 'never',
                avatar_url: null,
            }),
            /** A setting this forge doesn't know yet restricts nothing. */
            createProject({
                default_branch: 'main',
                visibility: 'public',
                squash_option: 'some-new-option',
                avatar_url: null,
            }),
        ];

        const repos = await Promise.all(
            projects.map(async (project) => {
                const {forge} = createForge({
                    'GET /project': respond(project),
                });
                return selectFrom(await forge.getRepo(), {
                    defaultBranch: true,
                    isPrivate: true,
                    owner: {
                        username: true,
                        displayName: true,
                        avatarUrl: true,
                    },
                    allowedMergeMethods: true,
                });
            }),
        );

        assert.deepEquals(repos, [
            {
                defaultBranch: 'main',
                isPrivate: false,
                owner: {
                    username: 'example-owner',
                    displayName: 'Example Owner',
                    avatarUrl:
                        'https://gitlab.example.com/uploads/-/system/group/avatar/1/avatar.png',
                },
                allowedMergeMethods: {
                    [MergeMethod.Merge]: true,
                    [MergeMethod.Squash]: true,
                    [MergeMethod.Rebase]: false,
                    [MergeMethod.FastForward]: false,
                },
            },
            {
                defaultBranch: undefined,
                isPrivate: true,
                owner: {
                    username: 'example-owner',
                    displayName: 'Example Owner',
                    avatarUrl: 'https://secure.gravatar.com/avatar/1',
                },
                allowedMergeMethods: {
                    [MergeMethod.Merge]: false,
                    [MergeMethod.Squash]: true,
                    [MergeMethod.Rebase]: false,
                    [MergeMethod.FastForward]: false,
                },
            },
            {
                defaultBranch: 'main',
                isPrivate: true,
                owner: {
                    username: 'example-owner',
                    displayName: 'Example Owner',
                    avatarUrl: '',
                },
                allowedMergeMethods: {
                    [MergeMethod.Merge]: true,
                    [MergeMethod.Squash]: false,
                    [MergeMethod.Rebase]: false,
                    [MergeMethod.FastForward]: false,
                },
            },
            {
                defaultBranch: 'main',
                isPrivate: false,
                owner: {
                    username: 'example-owner',
                    displayName: 'Example Owner',
                    avatarUrl: '',
                },
                allowedMergeMethods: {
                    [MergeMethod.Merge]: true,
                    [MergeMethod.Squash]: true,
                    [MergeMethod.Rebase]: false,
                    [MergeMethod.FastForward]: false,
                },
            },
        ]);
    });
});

describe(`${GitlabForge.name} getRateLimit`, () => {
    /** Same as {@link respond} but with GitLab's rate limit headers. */
    function respondWithRateLimit(
        body: unknown,
        rateLimitHeaders: Readonly<Record<string, string>>,
    ) {
        return () => {
            return Response.json(body, {
                headers: rateLimitHeaders,
            });
        };
    }

    it('keeps the latest rate limit headers across responses that leave them out', async () => {
        const otherRepo = {
            host: 'gitlab.example.com',
            owner: 'other-owner',
            name: 'other-repo',
        };
        const project = {
            default_branch: 'main',
            web_url: 'https://gitlab.example.com/example-owner/example-repo',
            archived: false,
            visibility: 'public',
            squash_option: 'default_off',
            namespace: {
                full_path: 'example-owner',
                name: 'Example Owner',
                avatar_url: null,
                web_url: 'https://gitlab.example.com/example-owner',
            },
        };
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET merge_requests': respondWithRateLimit([], {
                'ratelimit-limit': '2000',
                'ratelimit-remaining': '1999',
                'ratelimit-reset': '1793534400',
            }),
            'GET /project': respond(project),
            'GET /projects/other-owner%2Fother-repo': respondWithRateLimit(project, {
                'ratelimit-limit': '2000',
                'ratelimit-remaining': '1998',
            }),
        });
        const otherForge = forge.forRepo(otherRepo);

        const beforeAnyRequest = await forge.getRateLimit();
        const requestCountBefore = requests.length;
        await forge.listPullRequests({});
        await forge.getRepo();
        const afterHeaders = await otherForge.getRateLimit();
        await otherForge.getRepo();

        assert.deepEquals(
            {
                beforeAnyRequest,
                requestCountBefore,
                afterHeaders,
                afterOtherRepo: await forge.getRateLimit(),
            },
            {
                beforeAnyRequest: undefined,
                requestCountBefore: 0,
                afterHeaders: {
                    limit: 2000,
                    remaining: 1999,
                    resetAt: createUtcFullDate('2026-11-01T12:00:00.000Z'),
                },
                afterOtherRepo: {
                    limit: 2000,
                    remaining: 1998,
                    resetAt: undefined,
                },
            },
        );
    });
});

describe(`${GitlabForge.name} listPullRequests`, () => {
    it('pages through merge requests with filters', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET merge_requests'(url) {
                return url.searchParams.page?.[0] === '1'
                    ? respond(
                          [
                              createGitlabMergeRequest(),
                              createGitlabMergeRequest({
                                  iid: 6,
                                  source_project_id: 11,
                              }),
                          ],
                          2,
                      )()
                    : respond([
                          createGitlabMergeRequest({
                              iid: 7,
                          }),
                      ])();
            },
        });

        const output = await forge.listPullRequests({
            state: PullRequestState.Merged,
            headBranch: 'feature',
            baseBranch: 'main',
            isReviewRequested: true,
            sort: PullRequestSort.UpdatedAscending,
        });

        assert.deepEquals(
            {
                numbers: output.items.map((item) => item.number),
                isTruncated: output.isTruncated,
                searches: requests.slice(1).map((request) => request.url.search),
            },
            {
                numbers: [
                    5,
                    7,
                ],
                isTruncated: false,
                searches: [
                    '?state=merged&source_branch=feature&target_branch=main&reviewer_username=viewer-user&order_by=updated_at&sort=asc&with_labels_details=true&page=1&per_page=100',
                    '?state=merged&source_branch=feature&target_branch=main&reviewer_username=viewer-user&order_by=updated_at&sort=asc&with_labels_details=true&page=2&per_page=100',
                ],
            },
        );
    });
    it('encodes each search value and path segment once', async () => {
        const {forge, requests} = createForge({
            'GET merge_requests': respond([]),
            'GET releases/v1.0.0%2Fbeta%231': respond(createGitlabRelease()),
        });

        await forge.listPullRequests({
            headBranch: 'fix/#123-bug',
        });
        await forge.getReleaseByTag({
            tagName: 'v1.0.0/beta#1',
        });

        assert.deepEquals(
            requests.map((request) => {
                return {
                    pathname: request.url.pathname,
                    sourceBranch: request.url.searchParams.source_branch?.map((value) => {
                        return decodeURIComponent(value);
                    }),
                };
            }),
            [
                {
                    pathname: `${projectPrefix}/merge_requests`,
                    sourceBranch: [
                        'fix/#123-bug',
                    ],
                },
                {
                    pathname: `${projectPrefix}/releases/v1.0.0%2Fbeta%231`,
                    sourceBranch: undefined,
                },
            ],
        );
    });
    it('stops at maxCount and keeps cross-repo merge requests without a head branch filter', async () => {
        const {forge, requests} = createForge({
            'GET merge_requests': respond(
                [
                    createGitlabMergeRequest({
                        source_project_id: 11,
                        labels: [
                            {
                                name: 'bug',
                                color: '#d73a4a',
                            },
                        ],
                    }),
                    createGitlabMergeRequest({
                        iid: 6,
                        source_project_id: 11,
                    }),
                    createGitlabMergeRequest({
                        iid: 7,
                    }),
                ],
                2,
            ),
            'GET /projects/11': respond({
                path: 'example-fork',
                namespace: {
                    full_path: 'fork-owner',
                },
            }),
        });
        const output = await forge.listPullRequests({
            maxCount: 2,
        });
        const forkRepo = {
            host: 'gitlab.example.com',
            owner: 'fork-owner',
            name: 'example-fork',
        };

        assert.deepEquals(
            {
                items: output.items.map((item) => {
                    return selectFrom(item, {
                        number: true,
                        isCrossRepository: true,
                        headRepo: true,
                        labels: true,
                    });
                }),
                isTruncated: output.isTruncated,
                forkLookupCount: requests.filter((request) => {
                    return request.url.pathname === '/api/v4/projects/11';
                }).length,
            },
            {
                items: [
                    {
                        number: 5,
                        isCrossRepository: true,
                        headRepo: forkRepo,
                        labels: [
                            {
                                name: 'bug',
                                color: '#d73a4a',
                            },
                        ],
                    },
                    {
                        number: 6,
                        isCrossRepository: true,
                        headRepo: forkRepo,
                        labels: [],
                    },
                ],
                isTruncated: true,
                forkLookupCount: 1,
            },
        );
    });
    it('adds review request details and the author role, paging the notes until the request is found', async () => {
        const noteRequests: string[] = [];
        const {forge} = createForge({
            ...viewerRoute,
            'GET merge_requests': respond([
                createGitlabMergeRequest(),
            ]),
            'POST /api/graphql': respondIncludeQuery(),
            [`GET ${mergeRequestPrefix}/notes`](url) {
                const page = new URLSearchParams(url.search).get('page') || '1';
                noteRequests.push(page);

                return page === '1'
                    ? respond(
                          [
                              {
                                  body: 'requested review from @someone-else',
                                  author: createGitlabUser(),
                                  created_at: '2026-10-29T08:00:00.000Z',
                                  system: true,
                              },
                          ],
                          2,
                      )()
                    : respond([
                          {
                              body: 'requested review from @reviewer-user',
                              author: createGitlabUser({
                                  username: 'requester-user',
                              }),
                              created_at: '2026-10-29T09:00:00.000Z',
                              system: true,
                          },
                      ])();
            },
            'GET members/all/101': respond({
                access_level: 50,
            }),
        });
        const {items} = await forge.listPullRequests({
            include: {
                [PullRequestInclude.Reviews]: true,
                [PullRequestInclude.AuthorRoles]: true,
            },
        });

        assert.deepEquals(
            {
                authorRole: items[0]?.authorRole,
                requestedBy: items[0]?.reviewRequests[0]?.requestedBy?.username,
                noteRequests,
            },
            {
                authorRole: AuthorRole.Owner,
                requestedBy: 'requester-user',
                noteRequests: [
                    '1',
                    '2',
                ],
            },
        );
    });
    it('adds every include with one GraphQL query per page', async () => {
        const readyNote = {
            body: 'marked this merge request as **ready**',
            author: createGitlabUser({
                username: 'author-user',
            }),
            created_at: '2026-10-31T10:00:00.000Z',
            system: true,
        };
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET merge_requests': respond([
                createGitlabMergeRequest({
                    detailed_merge_status: 'discussions_not_resolved',
                }),
                createGitlabMergeRequest({
                    iid: 6,
                    references: {
                        full: 'example-owner/example-repo!6',
                    },
                    detailed_merge_status: 'some_future_status',
                }),
            ]),
            'POST /api/graphql': respondIncludeQuery((iid) => {
                return iid === '5'
                    ? {
                          approvedBy: {
                              nodes: [
                                  createGitlabGraphqlUser(),
                              ],
                          },
                          reviewers: {
                              nodes: [
                                  createGitlabGraphqlReviewer({
                                      mergeRequestInteraction: {
                                          reviewState: 'APPROVED',
                                          approvedAt: '2026-11-01T10:00:00Z',
                                          updatedAt: '2026-11-01T10:00:00Z',
                                      },
                                  }),
                              ],
                          },
                          mergeabilityChecks: [
                              {
                                  identifier: 'DISCUSSIONS_NOT_RESOLVED',
                                  status: 'FAILED',
                              },
                              {
                                  identifier: 'NEED_REBASE',
                                  status: 'FAILED',
                              },
                          ],
                      }
                    : {
                          headPipeline: null,
                          reviewers: null,
                          approvedBy: null,
                      };
            }),
            'GET merge_requests/5/notes': respond([
                readyNote,
            ]),
            'GET merge_requests/6/notes': respond([]),
        });

        const {items} = await forge.listPullRequests({
            include: {
                [PullRequestInclude.Checks]: true,
                [PullRequestInclude.Reviews]: true,
                [PullRequestInclude.Threads]: true,
                [PullRequestInclude.DiffStats]: true,
                [PullRequestInclude.MergeStatus]: true,
                [PullRequestInclude.ReadyAt]: true,
            },
        });

        assert.deepEquals(
            {
                items: items.map((item) => {
                    return {
                        ...selectFrom(item, {
                            number: true,
                            reviewRequests: true,
                            reviewGate: true,
                            threadCounts: true,
                            diffStats: true,
                            commitCount: true,
                            mergeStatus: true,
                            markedReadyAt: true,
                            viewerReviewStatus: {
                                action: true,
                            },
                        }),
                        checkCounts: item.checkSummary.counts,
                        verdicts: item.latestVerdicts.map((review) => {
                            return selectFrom(review, {
                                id: true,
                                state: true,
                                submittedAt: true,
                            });
                        }),
                    };
                }),
                requests: requests.map((request) => {
                    return `${request.method} ${request.url.pathname}${request.url.search}`;
                }),
            },
            {
                items: [
                    {
                        number: 5,
                        reviewRequests: [],
                        reviewGate: {
                            state: ReviewGateState.NotRequired,
                            approvalsRequired: 0,
                            approvalsLeft: 0,
                        },
                        threadCounts: {
                            resolved: 1,
                            total: 2,
                        },
                        diffStats: {
                            additions: 10,
                            deletions: 4,
                            changedFiles: 2,
                        },
                        commitCount: 3,
                        mergeStatus: {
                            canMerge: false,
                            blockers: [
                                MergeBlocker.UnresolvedThreads,
                                MergeBlocker.BehindBase,
                            ],
                        },
                        markedReadyAt: createUtcFullDate('2026-10-31T10:00:00.000Z'),
                        viewerReviewStatus: {
                            action: ViewerReviewAction.NotInvolved,
                        },
                        checkCounts: {
                            success: 1,
                            failure: 0,
                            pending: 0,
                            neutral: 0,
                        },
                        verdicts: [
                            {
                                id: 'approval/reviewer-user',
                                state: ReviewState.Approved,
                                submittedAt: createUtcFullDate('2026-11-01T10:00:00.000Z'),
                            },
                        ],
                    },
                    {
                        number: 6,
                        reviewRequests: [],
                        reviewGate: {
                            state: ReviewGateState.NotRequired,
                            approvalsRequired: 0,
                            approvalsLeft: 0,
                        },
                        threadCounts: {
                            resolved: 1,
                            total: 2,
                        },
                        diffStats: {
                            additions: 10,
                            deletions: 4,
                            changedFiles: 2,
                        },
                        commitCount: 3,
                        mergeStatus: {
                            canMerge: false,
                            blockers: [
                                MergeBlocker.Unknown,
                            ],
                        },
                        markedReadyAt: undefined,
                        viewerReviewStatus: {
                            action: ViewerReviewAction.NotInvolved,
                        },
                        checkCounts: {
                            success: 0,
                            failure: 0,
                            pending: 0,
                            neutral: 0,
                        },
                        verdicts: [],
                    },
                ],
                requests: [
                    `GET ${projectPrefix}/merge_requests?state=all&order_by=created_at&sort=desc&with_labels_details=true&page=1&per_page=40`,
                    'GET /api/v4/user',
                    'POST /api/graphql',
                    `GET ${projectPrefix}/merge_requests/5/notes?activity_filter=only_activity&order_by=created_at&sort=desc&page=1&per_page=100`,
                    `GET ${projectPrefix}/merge_requests/6/notes?activity_filter=only_activity&order_by=created_at&sort=desc&page=1&per_page=100`,
                ],
            },
        );
    });
    it('falls back to REST for many jobs and undated reviews', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET merge_requests': respond([
                createGitlabMergeRequest(),
            ]),
            'POST /api/graphql': respondIncludeQuery(() => {
                return {
                    headPipeline: {
                        ...assertWrap.isDefined(createGitlabIncludeNode().headPipeline),
                        jobs: {
                            pageInfo: {
                                hasNextPage: true,
                            },
                            nodes: [],
                        },
                    },
                    /** Approved by someone who isn't a reviewer, so GraphQL can't date it. */
                    approvedBy: {
                        nodes: [
                            createGitlabGraphqlUser({
                                username: 'approver-user',
                            }),
                        ],
                    },
                };
            }),
            'GET pipelines/77/jobs': respond([
                createGitlabJob(),
                createGitlabJob({
                    name: 'lint',
                    status: 'failed',
                }),
            ]),
            ...createGitlabReviewRoutes(mergeRequestPrefix),
            [`GET ${mergeRequestPrefix}/reviewers`]: respond([
                createGitlabReviewer({
                    user: createGitlabUser({
                        username: 'viewer-user',
                    }),
                }),
            ]),
            [`GET ${mergeRequestPrefix}/approvals`]: respond({
                approved_by: [
                    {
                        user: createGitlabUser({
                            username: 'approver-user',
                        }),
                        approved_at: '2026-11-01T10:00:00.000Z',
                    },
                ],
            }),
        });

        const [item] = (
            await forge.listPullRequests({
                include: {
                    [PullRequestInclude.Checks]: true,
                    [PullRequestInclude.Reviews]: true,
                },
            })
        ).items;

        assert.deepEquals(
            {
                checkCounts: item?.checkSummary.counts,
                verdictIds: item?.latestVerdicts.map((review) => review.id),
                reviewRequests: item?.reviewRequests.map((request) => request.user?.username),
                viewerAction: item?.viewerReviewStatus.action,
                restPaths: requests
                    .map((request) => request.url.pathname)
                    .filter((pathname) => {
                        return (
                            pathname.startsWith(`${projectPrefix}/pipelines`) ||
                            pathname.startsWith(`${projectPrefix}/${mergeRequestPrefix}`)
                        );
                    })
                    .toSorted(),
            },
            {
                checkCounts: {
                    success: 1,
                    failure: 1,
                    pending: 0,
                    neutral: 0,
                },
                verdictIds: [
                    'approval/approver-user',
                ],
                reviewRequests: [
                    'viewer-user',
                ],
                viewerAction: ViewerReviewAction.ReviewRequested,
                restPaths: [
                    `${projectPrefix}/${mergeRequestPrefix}/approvals`,
                    `${projectPrefix}/${mergeRequestPrefix}/draft_notes`,
                    `${projectPrefix}/${mergeRequestPrefix}/notes`,
                    `${projectPrefix}/${mergeRequestPrefix}/reviewers`,
                    `${projectPrefix}/pipelines/77/jobs`,
                ],
            },
        );
    });
    describe('on a server without GraphQL approval fields', () => {
        function createCommunityEditionForge(approvals: unknown) {
            const respondNormally = respondIncludeQuery();
            const queries: string[] = [];
            const {forge, requests} = createForge({
                'GET merge_requests': respond([
                    createGitlabMergeRequest(),
                ]),
                ...viewerRoute,
                'POST /api/graphql'(url, body) {
                    const {query} = assertWrapValidShape(
                        body,
                        defineShape({
                            query: '',
                        }),
                    );
                    queries.push(query);

                    return query.includes('approvalsRequired')
                        ? respond({
                              errors: [
                                  {
                                      message:
                                          "Field 'approvalsRequired' doesn't exist on type 'MergeRequest'",
                                  },
                              ],
                          })()
                        : respondNormally(url, body);
                },
                [`GET ${mergeRequestPrefix}/approvals`]: respond(approvals),
            });

            return {
                forge,
                requests,
                queries,
            };
        }

        it('reads approvals through REST, and asks GraphQL for them only once', async () => {
            const {forge, requests, queries} = createCommunityEditionForge({
                approved_by: [],
                approvals_required: 2,
                approvals_left: 1,
            });
            const params = {
                include: {
                    [PullRequestInclude.Reviews]: true,
                },
            } as const;
            const [first] = (await forge.listPullRequests(params)).items;
            const [second] = (await forge.listPullRequests(params)).items;

            assert.deepEquals(
                {
                    gates: [
                        first?.reviewGate,
                        second?.reviewGate,
                    ],
                    queriesWithApprovals: queries.filter((query) => {
                        return query.includes('approvalsRequired');
                    }).length,
                    approvalRequestCount: requests.filter((request) => {
                        return request.url.pathname.endsWith('/approvals');
                    }).length,
                },
                {
                    gates: [
                        {
                            state: ReviewGateState.ReviewRequired,
                            approvalsRequired: 2,
                            approvalsLeft: 1,
                        },
                        {
                            state: ReviewGateState.ReviewRequired,
                            approvalsRequired: 2,
                            approvalsLeft: 1,
                        },
                    ],
                    queriesWithApprovals: 1,
                    approvalRequestCount: 2,
                },
            );
        });
        it('leaves the gate unknown when REST has no counts either', async () => {
            const {forge} = createCommunityEditionForge({
                approved_by: [],
            });
            const [item] = (
                await forge.listPullRequests({
                    include: {
                        [PullRequestInclude.Reviews]: true,
                    },
                })
            ).items;

            assert.deepEquals(item?.reviewGate, {
                state: undefined,
                approvalsRequired: undefined,
                approvalsLeft: undefined,
            });
        });
        it('does not hide other GraphQL errors', async () => {
            const {forge} = createForge({
                'GET merge_requests': respond([
                    createGitlabMergeRequest(),
                ]),
                ...viewerRoute,
                'POST /api/graphql': respond({
                    errors: [
                        {
                            message:
                                "Field 'mergeabilityChecks' doesn't exist on type 'MergeRequest'",
                        },
                    ],
                }),
            });

            await assert.throws(
                async () => {
                    await forge.listPullRequests({
                        include: {
                            [PullRequestInclude.Reviews]: true,
                        },
                    });
                },
                {
                    matchConstructor: GitlabGraphqlError,
                },
            );
        });
    });
    it('types and returns only the selected includes', async () => {
        const {forge} = createForge({
            'GET merge_requests': respond([
                createGitlabMergeRequest(),
            ]),
            'POST /api/graphql': respondIncludeQuery(),
        });

        const {items} = await forge.listPullRequests({
            include: {
                [PullRequestInclude.Threads]: true,
            },
        });
        const [item] = items;

        assert.tsType(items).equals<
            (PullRequest & {
                threadCounts: ThreadCounts;
            })[]
        >();
        assert.deepEquals(
            {
                threadCounts: item?.threadCounts,
                hasCheckSummary: !!item && 'checkSummary' in item,
            },
            {
                threadCounts: {
                    resolved: 1,
                    total: 2,
                },
                hasCheckSummary: false,
            },
        );
    });
});

describe(`${GitlabForge.name} searchPullRequests`, () => {
    const nestedMergeRequest = createGitlabMergeRequest({
        iid: 8,
        web_url:
            'https://gitlab.example.com/example-group/example-subgroup/example-repo/-/merge_requests/8',
        references: {
            full: 'example-group/example-subgroup/example-repo!8',
        },
    });
    const viewerReviewer = createGitlabGraphqlReviewer({
        username: 'viewer-user',
    });

    it('adds includes for a nested group in one GraphQL query', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET /merge_requests': respond([
                nestedMergeRequest,
            ]),
            'GET /projects/example-group%2Fexample-subgroup%2Fexample-repo/merge_requests/8/notes':
                respond([]),
            'POST /api/graphql': respondIncludeQuery(() => {
                return {
                    reviewers: {
                        nodes: [
                            viewerReviewer,
                        ],
                    },
                    headPipeline: {
                        ...assertWrap.isDefined(createGitlabIncludeNode().headPipeline),
                        jobs: {
                            pageInfo: {
                                hasNextPage: false,
                            },
                            nodes: [
                                {
                                    name: 'test',
                                    status: 'SUCCESS',
                                    allowFailure: false,
                                    webPath:
                                        '/example-group/example-subgroup/example-repo/-/jobs/1',
                                },
                                {
                                    name: 'lint',
                                    status: 'FAILED',
                                    allowFailure: false,
                                    webPath:
                                        '/example-group/example-subgroup/example-repo/-/jobs/2',
                                },
                            ],
                        },
                    },
                };
            }),
        });

        const output = await forge.searchPullRequests({
            state: PullRequestState.Open,
            isAssigned: true,
            isReviewRequested: true,
            createdAfter: createUtcFullDate('2026-10-01T00:00:00.000Z'),
            ignoredCheckNames: [
                'lint',
            ],
            include: {
                [PullRequestInclude.Checks]: true,
                [PullRequestInclude.Reviews]: true,
            },
        });

        assert.deepEquals(
            {
                items: output.items.map((item) => {
                    return {
                        ...selectFrom(item, {
                            number: true,
                            baseRepo: true,
                            viewerReviewStatus: {
                                action: true,
                            },
                        }),
                        counts: item.checkSummary.counts,
                    };
                }),
                isTruncated: output.isTruncated,
                rateLimit: output.rateLimit,
                requests: requests.map((request) => `${request.method} ${request.url.pathname}`),
                search: requests.find(
                    (request) => request.url.pathname === '/api/v4/merge_requests',
                )?.url.search,
                variables: assertWrapValidShape(
                    requests.find((request) => request.method === HttpMethod.Post)?.body,
                    includeQueryBodyShape,
                ).variables,
            },
            {
                items: [
                    {
                        number: 8,
                        baseRepo: {
                            host: 'gitlab.example.com',
                            owner: 'example-group/example-subgroup',
                            name: 'example-repo',
                        },
                        viewerReviewStatus: {
                            action: ViewerReviewAction.ReviewRequested,
                        },
                        counts: {
                            success: 1,
                            failure: 0,
                            pending: 0,
                            neutral: 0,
                        },
                    },
                ],
                isTruncated: false,
                rateLimit: undefined,
                requests: [
                    'GET /api/v4/user',
                    'GET /api/v4/merge_requests',
                    'POST /api/graphql',
                    'GET /api/v4/projects/example-group%2Fexample-subgroup%2Fexample-repo/merge_requests/8/notes',
                ],
                search: '?scope=all&state=opened&created_after=2026-10-01T00%3A00%3A00.000Z&order_by=created_at&sort=desc&with_labels_details=true&assignee_username=viewer-user&reviewer_username=viewer-user&page=1&per_page=100',
                variables: {
                    p0: 'example-group/example-subgroup/example-repo',
                    p0Iids: [
                        '8',
                    ],
                },
            },
        );
    });
    it('merges, dedupes, and sorts the involved searches', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET /merge_requests'(url) {
                return respond(
                    url.searchParams.author_username
                        ? [
                              createGitlabMergeRequest({
                                  iid: 9,
                                  created_at: '2026-10-20T00:00:00.000Z',
                              }),
                          ]
                        : [
                              nestedMergeRequest,
                          ],
                )();
            },
        });

        const sortedNumbers = await Promise.all(
            [
                PullRequestSort.CreatedAscending,
                PullRequestSort.CreatedDescending,
            ].map(async (sort) => {
                return (
                    await forge.searchPullRequests({
                        isInvolved: true,
                        sort,
                    })
                ).items.map((item) => item.number);
            }),
        );

        assert.deepEquals(
            {
                sortedNumbers,
                searchedUsernameParams: removeDuplicates(
                    requests
                        .filter((request) => request.url.pathname === '/api/v4/merge_requests')
                        .map((request) => {
                            return getObjectTypedKeys(request.url.searchParams)
                                .filter((key) => key.endsWith('_username'))
                                .join(',');
                        }),
                ).toSorted(),
                /** No includes, so nothing past the searches. */
                hasOtherRequests: requests.some((request) => {
                    return (
                        !request.url.pathname.endsWith('/merge_requests') &&
                        !request.url.pathname.endsWith('/user')
                    );
                }),
            },
            {
                sortedNumbers: [
                    [
                        9,
                        8,
                    ],
                    [
                        8,
                        9,
                    ],
                ],
                searchedUsernameParams: [
                    'assignee_username',
                    'author_username',
                    'reviewer_username',
                ],
                hasOtherRequests: false,
            },
        );
    });
    function createSearchResults(count: number) {
        return createArray(count, (index) => {
            return createGitlabMergeRequest({
                iid: 100 + index,
                web_url: `https://gitlab.example.com/example-owner/example-repo/-/merge_requests/${100 + index}`,
                references: {
                    full: `example-owner/example-repo!${100 + index}`,
                },
            });
        });
    }
    function readIncludeQueryIids(requests: ReadonlyArray<{method: string; body: unknown}>) {
        return requests
            .filter((request) => request.method === HttpMethod.Post)
            .map((request) => {
                return assertWrapValidShape(request.body, includeQueryBodyShape).variables.p0Iids;
            });
    }

    it('only adds includes up to maxCount', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET /merge_requests': respond(createSearchResults(3)),
            'POST /api/graphql': respondIncludeQuery(),
        });

        assert.deepEquals(
            {
                isTruncated: (
                    await forge.searchPullRequests({
                        maxCount: 1,
                        include: {
                            [PullRequestInclude.Threads]: true,
                        },
                    })
                ).isTruncated,
                queriedIids: readIncludeQueryIids(requests),
            },
            {
                isTruncated: true,
                queriedIids: [
                    [
                        '100',
                    ],
                ],
            },
        );
    });
    it('reads ready notes a few merge requests at a time', async () => {
        const inFlightCounts: number[] = [];
        const results = createSearchResults(12);
        const {forge} = createForge({
            ...viewerRoute,
            'GET /merge_requests': respond(results),
            ...arrayToObject(results, (mergeRequest) => {
                return {
                    key: `GET merge_requests/${mergeRequest.iid}/notes`,
                    async value() {
                        inFlightCounts.push((inFlightCounts.at(-1) ?? 0) + 1);
                        await wait({
                            milliseconds: 1,
                        });
                        inFlightCounts.push(assertWrap.isDefined(inFlightCounts.at(-1)) - 1);
                        return respond([])();
                    },
                };
            }),
        });

        assert.deepEquals(
            {
                itemCount: (
                    await forge.searchPullRequests({
                        include: {
                            [PullRequestInclude.ReadyAt]: true,
                        },
                    })
                ).items.length,
                maxInFlight: Math.max(...inFlightCounts),
            },
            {
                itemCount: 12,
                maxInFlight: 5,
            },
        );
    });
    it('drops merge requests the viewer already reviewed and stops once it has one more than maxCount', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET /merge_requests': respond(createSearchResults(90)),
            'POST /api/graphql': respondIncludeQuery((iid) => {
                return {
                    reviewers:
                        iid === '100'
                            ? null
                            : {
                                  nodes: [
                                      /**
                                       * Only the second batch has merge requests still waiting on
                                       * the viewer.
                                       */
                                      Number(iid) < 100 + 40 + 2
                                          ? createGitlabGraphqlReviewer({
                                                username: 'viewer-user',
                                                mergeRequestInteraction: {
                                                    reviewState: 'REVIEWED',
                                                    approvedAt: null,
                                                    updatedAt: '2026-11-01T10:00:00Z',
                                                },
                                            })
                                          : viewerReviewer,
                                  ],
                              },
                };
            }),
        });

        const output = await forge.searchPullRequests({
            isReviewRequested: true,
            maxCount: 3,
        });

        assert.deepEquals(
            {
                numbers: output.items.map((item) => item.number),
                isTruncated: output.isTruncated,
                queriedIidCounts: readIncludeQueryIids(requests).map((iids) => iids?.length),
            },
            {
                numbers: [
                    142,
                    143,
                    144,
                ],
                isTruncated: true,
                /** Two batches are enough, so the third is never queried. */
                queriedIidCounts: [
                    40,
                    40,
                ],
            },
        );
    });
    it('throws when GraphQL leaves out a merge request', async () => {
        const {forge} = createForge({
            ...viewerRoute,
            'GET /merge_requests': respond(createSearchResults(1)),
            'POST /api/graphql': respond({
                data: {
                    p0: null,
                },
            }),
        });

        await assert.throws(
            forge.searchPullRequests({
                include: {
                    [PullRequestInclude.DiffStats]: true,
                },
            }),
            {
                matchMessage:
                    "GitLab's GraphQL API didn't return merge request example-owner/example-repo!100",
            },
        );
    });
});

describe(`${GitlabForge.name} searchPullRequests filters`, () => {
    const otherRepo = {
        host: 'gitlab.example.com',
        owner: 'other-owner',
        name: 'other-repo',
    };
    const otherProjectPath = '/projects/other-owner%2Fother-repo';
    const otherMergeRequest = createGitlabMergeRequest({
        iid: 7,
        web_url: 'https://gitlab.example.com/other-owner/other-repo/-/merge_requests/7',
        references: {
            full: 'other-owner/other-repo!7',
        },
        created_at: '2026-10-27T00:00:00.000Z',
    });
    const exampleMergeRequest = createGitlabMergeRequest({
        iid: 6,
        web_url: 'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/6',
        references: {
            full: 'example-owner/example-repo!6',
        },
    });
    const nestedMergeRequest = createGitlabMergeRequest({
        iid: 8,
        web_url:
            'https://gitlab.example.com/example-group/example-subgroup/example-repo/-/merge_requests/8',
        references: {
            full: 'example-group/example-subgroup/example-repo!8',
        },
    });
    const viewerUser = createGitlabUser({
        id: 100,
        username: 'viewer-user',
    });

    const searchedKeys = [
        'author_username',
        'assignee_username',
        'reviewer_username',
        'assignee_id',
        'wip',
        'non_archived',
        'not[author_username]',
        'not[assignee_username]',
        'approved_by_usernames[]',
    ];
    /** Only the filter params that were sent, since `parseUrl` doesn't read `[]` keys. */
    function findSearches(
        requests: ReadonlyArray<Pick<MockRequest, 'url'>>,
    ): ({path: string} & Partial<Record<string, string | null>>)[] {
        return requests
            .filter((request) => request.url.pathname.endsWith('/merge_requests'))
            .map((request) => {
                const searchParams = new URLSearchParams(request.url.search);
                return {
                    path: request.url.pathname.replace('/api/v4', ''),
                    ...arrayToObject(
                        searchedKeys.filter((key) => searchParams.has(key)),
                        (key) => {
                            return {
                                key,
                                value: searchParams.get(key),
                            };
                        },
                    ),
                };
            });
    }
    function createProject(isArchived: boolean) {
        return {
            default_branch: 'main',
            web_url: 'https://gitlab.example.com/other-owner/other-repo',
            archived: isArchived,
            visibility: 'public',
            squash_option: 'default_off',
            namespace: {
                full_path: 'other-owner',
                name: 'Other Owner',
                avatar_url: null,
                web_url: 'https://gitlab.example.com/other-owner',
            },
        };
    }
    function respondNotFound() {
        return respondStatus(HttpStatus.NotFound, {
            message: '404 Project Not Found',
        });
    }

    it('sends the query filters', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET /merge_requests': respond([
                nestedMergeRequest,
            ]),
        });

        await forge.searchPullRequests({
            isAuthored: true,
            isDraft: true,
            hasAssignees: true,
            isArchivedExcluded: true,
            not: {
                isAuthored: true,
                isAssigned: true,
            },
        });
        await forge.searchPullRequests({
            isDraft: false,
            hasAssignees: false,
        });

        assert.deepEquals(findSearches(requests), [
            {
                path: '/merge_requests',
                author_username: 'viewer-user',
                assignee_id: 'Any',
                wip: 'yes',
                non_archived: 'true',
                'not[author_username]': 'viewer-user',
                'not[assignee_username]': 'viewer-user',
            },
            {
                path: '/merge_requests',
                assignee_id: 'None',
                wip: 'no',
            },
        ]);
    });
    it('filters the assignee count itself when the query already sends assignee_username', async () => {
        const assignedMergeRequest = createGitlabMergeRequest({
            assignees: [
                viewerUser,
            ],
        });
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET /merge_requests': respond([
                assignedMergeRequest,
                exampleMergeRequest,
            ]),
        });

        const outputs = await Promise.all([
            forge.searchPullRequests({
                isAssigned: true,
                hasAssignees: true,
            }),
            forge.searchPullRequests({
                isAssigned: true,
                hasAssignees: false,
            }),
            forge.searchPullRequests({
                isInvolved: true,
                hasAssignees: false,
            }),
        ]);

        assert.deepEquals(
            {
                numbers: outputs.map((output) => output.items.map((item) => item.number)),
                assigneeIds: findSearches(requests).map((search) => search.assignee_id),
            },
            {
                numbers: [
                    [
                        5,
                    ],
                    [
                        6,
                    ],
                    [
                        6,
                    ],
                ],
                assigneeIds: [
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                ],
            },
        );
    });
    it('matches direct review requests the same as review requests', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET /merge_requests': respond([
                nestedMergeRequest,
                exampleMergeRequest,
            ]),
            'POST /api/graphql': respondIncludeQuery((iid) => {
                return {
                    reviewers: {
                        nodes: [
                            createGitlabGraphqlReviewer({
                                username: 'viewer-user',
                                mergeRequestInteraction: {
                                    reviewState: iid === '8' ? 'UNREVIEWED' : 'REVIEWED',
                                    approvedAt: null,
                                    updatedAt: '2026-11-01T10:00:00Z',
                                },
                            }),
                        ],
                    },
                };
            }),
        });

        const output = await forge.searchPullRequests({
            isRequestedDirectly: true,
        });

        assert.deepEquals(
            {
                numbers: output.items.map((item) => item.number),
                searches: findSearches(requests),
            },
            {
                numbers: [
                    8,
                ],
                searches: [
                    {
                        path: '/merge_requests',
                        reviewer_username: 'viewer-user',
                    },
                ],
            },
        );
    });
    it('leaves out only the review requests that are still waiting for not.isReviewRequested', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET /merge_requests': respond([
                nestedMergeRequest,
                exampleMergeRequest,
            ]),
            'POST /api/graphql': respondIncludeQuery((iid) => {
                return {
                    reviewers: {
                        nodes: [
                            createGitlabGraphqlReviewer({
                                username: 'viewer-user',
                                mergeRequestInteraction: {
                                    reviewState: iid === '8' ? 'UNREVIEWED' : 'REVIEWED',
                                    approvedAt: null,
                                    updatedAt: '2026-11-01T10:00:00Z',
                                },
                            }),
                        ],
                    },
                };
            }),
        });

        const output = await forge.searchPullRequests({
            not: {
                isReviewRequested: true,
            },
        });

        assert.deepEquals(
            {
                numbers: output.items.map((item) => item.number),
                searches: findSearches(requests),
            },
            {
                numbers: [
                    6,
                ],
                /** Not `not[reviewer_username]`, which would leave out reviewers who reviewed. */
                searches: [
                    {
                        path: '/merge_requests',
                    },
                ],
            },
        );
    });
    describe('isReviewedByViewer', () => {
        const approvedMergeRequest = createGitlabMergeRequest({
            iid: 9,
            web_url: 'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/9',
            references: {
                full: 'example-owner/example-repo!9',
            },
            created_at: '2026-10-20T00:00:00.000Z',
        });
        const reviewStates: Readonly<Record<string, string>> = {
            '5': 'REVIEWED',
            '6': 'UNREVIEWED',
            '7': 'REVIEW_STARTED',
            '8': 'APPROVED',
        };

        function createReviewRoutes() {
            return {
                ...viewerRoute,
                'GET /merge_requests'(url: Pick<MockRequest['url'], 'search'>) {
                    return respond(
                        new URLSearchParams(url.search).has('approved_by_usernames[]')
                            ? [
                                  approvedMergeRequest,
                              ]
                            : [
                                  createGitlabMergeRequest(),
                                  exampleMergeRequest,
                                  otherMergeRequest,
                                  nestedMergeRequest,
                              ],
                    )();
                },
                'POST /api/graphql': respondIncludeQuery((iid) => {
                    return {
                        reviewers: {
                            nodes: [
                                createGitlabGraphqlReviewer({
                                    username: 'viewer-user',
                                    mergeRequestInteraction: {
                                        reviewState: reviewStates[iid] || 'UNREVIEWED',
                                        approvedAt: null,
                                        updatedAt: '2026-11-01T10:00:00Z',
                                    },
                                }),
                            ],
                        },
                    };
                }),
            };
        }

        it('finds submitted reviewer states and approvals by non-reviewers', async () => {
            const {forge, requests} = createForge(createReviewRoutes());

            const output = await forge.searchPullRequests({
                isReviewedByViewer: true,
            });

            assert.deepEquals(
                {
                    numbers: output.items.map((item) => item.number),
                    searches: findSearches(requests),
                },
                {
                    /**
                     * 5 is reviewed and 8 approved. 6 is requested, 7 only started, and 9 is an
                     * approval.
                     */
                    numbers: [
                        5,
                        8,
                        9,
                    ],
                    searches: [
                        {
                            path: '/merge_requests',
                            reviewer_username: 'viewer-user',
                        },
                        {
                            path: '/merge_requests',
                            'approved_by_usernames[]': 'viewer-user',
                        },
                    ],
                },
            );
        });
        it('keeps reviewer_username in both searches when a request is also required', async () => {
            const {forge, requests} = createForge(createReviewRoutes());

            const output = await forge.searchPullRequests({
                isReviewRequested: true,
                isReviewedByViewer: true,
            });

            assert.deepEquals(
                {
                    numbers: output.items.map((item) => item.number),
                    searches: findSearches(requests),
                },
                {
                    /** 9 was approved, and then its review was requested again. */
                    numbers: [
                        9,
                    ],
                    searches: [
                        {
                            path: '/merge_requests',
                            reviewer_username: 'viewer-user',
                        },
                        {
                            path: '/merge_requests',
                            reviewer_username: 'viewer-user',
                            'approved_by_usernames[]': 'viewer-user',
                        },
                    ],
                },
            );
        });
    });
    describe('repos', () => {
        const projectRoutes = {
            ...viewerRoute,
            'GET merge_requests': respond([
                exampleMergeRequest,
            ]),
            [`GET ${otherProjectPath}/merge_requests`]: respond([
                otherMergeRequest,
            ]),
        };

        it('searches one project for one repo', async () => {
            const {forge, requests} = createForge(projectRoutes);

            const output = await forge.searchPullRequests({
                repos: [
                    exampleRepo,
                ],
                isAuthored: true,
            });

            assert.deepEquals(
                {
                    numbers: output.items.map((item) => item.number),
                    searches: findSearches(requests),
                },
                {
                    numbers: [
                        6,
                    ],
                    searches: [
                        {
                            path: `${projectPrefix.replace('/api/v4', '')}/merge_requests`,
                            author_username: 'viewer-user',
                        },
                    ],
                },
            );
        });
        it('merges the projects of several repos in sort order and ignores other hosts', async () => {
            const {forge, requests} = createForge(projectRoutes);

            const repos = [
                exampleRepo,
                otherRepo,
                {
                    ...otherRepo,
                    host: 'other-host.example.com',
                },
            ];
            const descending = await forge.searchPullRequests({
                repos,
                sort: PullRequestSort.CreatedDescending,
                maxCount: 1,
            });
            const ascending = await forge.searchPullRequests({
                repos,
                sort: PullRequestSort.CreatedAscending,
                maxCount: 1,
            });

            assert.deepEquals(
                {
                    descending: descending.items.map((item) => item.number),
                    ascending: ascending.items.map((item) => item.number),
                    isTruncated: ascending.isTruncated,
                    searchedPaths: removeDuplicates(
                        findSearches(requests).map((search) => search.path),
                    ).toSorted(),
                },
                {
                    descending: [
                        6,
                    ],
                    ascending: [
                        7,
                    ],
                    isTruncated: true,
                    searchedPaths: [
                        `${projectPrefix.replace('/api/v4', '')}/merge_requests`,
                        `${otherProjectPath}/merge_requests`,
                    ],
                },
            );
        });
        it('searches nothing without a repo on this host', async () => {
            const {forge, requests} = createForge(viewerRoute);

            const output = await forge.searchPullRequests({
                repos: [
                    {
                        ...exampleRepo,
                        host: 'other-host.example.com',
                    },
                ],
            });

            assert.deepEquals(
                {
                    items: output.items,
                    requests: requests.map((request) => request.url.pathname),
                },
                {
                    items: [],
                    requests: [
                        '/api/v4/user',
                    ],
                },
            );
        });
        it('matches nothing for a repo that does not exist', async () => {
            const {forge} = createForge({
                ...projectRoutes,
                [`GET ${otherProjectPath}/merge_requests`]: respondNotFound(),
            });

            const output = await forge.searchPullRequests({
                repos: [
                    otherRepo,
                    exampleRepo,
                ],
            });

            assert.deepEquals(
                output.items.map((item) => item.number),
                [
                    6,
                ],
            );
        });
        it('rethrows other project errors', async () => {
            const {forge} = createForge({
                ...projectRoutes,
                [`GET ${otherProjectPath}/merge_requests`]: respondStatus(HttpStatus.Forbidden),
            });

            await assert.throws(
                forge.searchPullRequests({
                    repos: [
                        otherRepo,
                    ],
                }),
                {
                    matchMessage: 'HTTP 403',
                },
            );
        });
        it('leaves out archived and missing repos with isArchivedExcluded', async () => {
            const {forge, requests} = createForge({
                ...projectRoutes,
                'GET /project': respond(createProject(false)),
                [`GET ${otherProjectPath}`]: respond(createProject(true)),
                'GET /projects/missing-owner%2Fmissing-repo': respondNotFound(),
            });

            const output = await forge.searchPullRequests({
                isArchivedExcluded: true,
                repos: [
                    exampleRepo,
                    otherRepo,
                    {
                        ...otherRepo,
                        owner: 'missing-owner',
                        name: 'missing-repo',
                    },
                ],
            });

            assert.deepEquals(
                {
                    numbers: output.items.map((item) => item.number),
                    searchedPaths: findSearches(requests).map((search) => search.path),
                },
                {
                    numbers: [
                        6,
                    ],
                    searchedPaths: [
                        `${projectPrefix.replace('/api/v4', '')}/merge_requests`,
                    ],
                },
            );
        });
        it("matches a repo's host regardless of case", async () => {
            const {forge, requests} = createForge({
                ...projectRoutes,
                'GET /project': respond(createProject(false)),
            });

            await forge.searchPullRequests({
                isArchivedExcluded: true,
                repos: [
                    {
                        ...exampleRepo,
                        host: exampleRepo.host.toUpperCase(),
                    },
                ],
            });

            assert.deepEquals(
                findSearches(requests).map((search) => search.path),
                [
                    `${projectPrefix.replace('/api/v4', '')}/merge_requests`,
                ],
            );
        });
        it('rethrows other project lookup errors', async () => {
            const {forge} = createForge({
                ...projectRoutes,
                [`GET ${otherProjectPath}`]: respondStatus(HttpStatus.Forbidden),
            });

            await assert.throws(
                forge.searchPullRequests({
                    isArchivedExcluded: true,
                    repos: [
                        otherRepo,
                    ],
                }),
                {
                    matchMessage: 'HTTP 403',
                },
            );
        });
    });
    it('filters out excluded repos before counting toward maxCount', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            'GET /merge_requests': respond([
                otherMergeRequest,
                exampleMergeRequest,
            ]),
        });

        const output = await forge.searchPullRequests({
            excludedRepos: [
                otherRepo,
            ],
            hasAssignees: false,
            maxCount: 1,
        });

        assert.deepEquals(
            {
                numbers: output.items.map((item) => item.number),
                isTruncated: output.isTruncated,
                /** A filtered list can't know how many it needs, so it takes a full page. */
                perPage: new URLSearchParams(
                    requests.find((request) => {
                        return request.url.pathname.endsWith('/merge_requests');
                    })?.url.search,
                ).get('per_page'),
            },
            {
                numbers: [
                    6,
                ],
                isTruncated: false,
                perPage: '100',
            },
        );
    });
});

describe(`${GitlabForge.name} reviews`, () => {
    const reviewRoutes = {
        ...viewerRoute,
        [`GET ${mergeRequestPrefix}/reviewers`]: respond([
            createGitlabReviewer({
                state: GitlabReviewerState.RequestedChanges,
                created_at: '2026-10-29T11:00:00.000Z',
            }),
            createGitlabReviewer({
                user: createGitlabUser({
                    username: 'other-reviewer',
                }),
                state: GitlabReviewerState.Approved,
            }),
            createGitlabReviewer({
                user: createGitlabUser({
                    username: 'future-reviewer',
                }),
                state: 'some-future-state',
            }),
        ]),
        [`GET ${mergeRequestPrefix}/approvals`]: respond({
            approved_by: [
                {
                    user: createGitlabUser({
                        username: 'other-reviewer',
                    }),
                    approved_at: '2026-10-29T10:00:00.000Z',
                },
            ],
        }),
        [`GET ${mergeRequestPrefix}/draft_notes`]: respond([
            createGitlabDraftNote(),
            createGitlabDraftNote({
                id: 302,
                note: 'Summary draft.',
                position: null,
            }),
        ]),
        [`GET ${mergeRequestPrefix}/notes`]: respond([
            {
                body: 'requested changes',
                author: createGitlabUser({
                    username: 'reviewer-user',
                }),
                created_at: '2026-10-30T12:00:00.000Z',
                system: true,
            },
        ]),
    };

    it('builds reviews from approvals, reviewer states, and draft notes', async () => {
        const {forge, requests} = createForge(reviewRoutes);

        assert.deepEquals(
            {
                reviews: (
                    await forge.listReviews({
                        pullRequestNumber: 5,
                    })
                ).items.map((review) => {
                    return selectFrom(review, {
                        id: true,
                        state: true,
                        body: true,
                        commitSha: true,
                        submittedAt: true,
                    });
                }),
                notesSearch: requests.find((request) => {
                    return request.url.pathname.endsWith(`/${mergeRequestPrefix}/notes`);
                })?.url.search,
            },
            {
                reviews: [
                    {
                        id: 'approval/other-reviewer',
                        state: ReviewState.Approved,
                        body: '',
                        commitSha: undefined,
                        submittedAt: createUtcFullDate('2026-10-29T10:00:00.000Z'),
                    },
                    {
                        id: 'reviewer/reviewer-user',
                        state: ReviewState.ChangesRequested,
                        body: '',
                        commitSha: undefined,
                        /** From the system note, not from when the reviewer was added. */
                        submittedAt: createUtcFullDate('2026-10-30T12:00:00.000Z'),
                    },
                    {
                        id: 'pending',
                        state: ReviewState.Pending,
                        body: 'Summary draft.',
                        commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                        submittedAt: undefined,
                    },
                ],
                notesSearch: '?activity_filter=only_activity&page=1&per_page=100',
            },
        );
    });
    it('skips system notes when no reviewer has a dated state', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            ...emptyReviewRoutes,
        });

        await forge.listReviews({
            pullRequestNumber: 5,
        });

        assert.isFalse(requests.some((request) => request.url.pathname.endsWith('/notes')));
    });
    it('gets one review, the pending review comments, and nothing for submitted reviews', async () => {
        const {forge} = createForge({
            ...reviewRoutes,
            'GET merge_requests/6/reviewers': respondStatus(404),
            'GET merge_requests/6/approvals': respondStatus(404),
            'GET merge_requests/6/draft_notes': respondStatus(404),
            'GET merge_requests/7/reviewers': respondStatus(400),
            'GET merge_requests/7/approvals': respondStatus(400),
            'GET merge_requests/7/draft_notes': respondStatus(400),
        });

        assert.deepEquals(
            {
                review: (
                    await forge.getReview({
                        pullRequestNumber: 5,
                        reviewId: 'reviewer/reviewer-user',
                    })
                )?.state,
                missing: await forge.getReview({
                    pullRequestNumber: 6,
                    reviewId: 'pending',
                }),
                pendingComments: await forge.listReviewComments({
                    pullRequestNumber: 5,
                    reviewId: 'pending',
                }),
                submittedComments: await forge.listReviewComments({
                    pullRequestNumber: 5,
                    reviewId: 'approval/other-reviewer',
                }),
            },
            {
                review: ReviewState.ChangesRequested,
                missing: undefined,
                pendingComments: {
                    items: [
                        {
                            id: '301',
                            path: 'src/index.ts',
                            line: 3,
                            isOutdated: false,
                            body: 'Draft comment.',
                            url: mergeRequestUrl,
                        },
                    ],
                    isTruncated: false,
                },
                submittedComments: {
                    items: [],
                    isTruncated: false,
                },
            },
        );
        await assert.throws(
            forge.getReview({
                pullRequestNumber: 7,
                reviewId: 'pending',
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('creates a pending review with comments and a body', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            ...diffVersionRoutes,
            [`POST ${mergeRequestPrefix}/draft_notes`]: respond(createGitlabDraftNote()),
        });

        const review = await forge.createReview({
            pullRequestNumber: 5,
            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            body: 'Pending body.',
            comments: [
                {
                    path: 'src/index.ts',
                    line: 3,
                    body: 'Line comment.',
                },
                {
                    path: 'src/new-file.ts',
                    line: 1,
                    body: 'New file comment.',
                },
            ],
        });

        assert.deepEquals(
            {
                review: selectFrom(review, {
                    id: true,
                    state: true,
                    body: true,
                    submittedAt: true,
                }),
                posted: requests
                    .filter((request) => request.method === HttpMethod.Post)
                    .map((request) => request.body),
            },
            {
                review: {
                    id: 'pending',
                    state: ReviewState.Pending,
                    body: 'Pending body.',
                    submittedAt: undefined,
                },
                posted: [
                    {
                        note: 'Line comment.',
                        position: {
                            position_type: 'text',
                            base_sha: '1111111111111111111111111111111111111111',
                            start_sha: '2222222222222222222222222222222222222222',
                            head_sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                            old_path: 'src/old-index.ts',
                            new_path: 'src/index.ts',
                            new_line: 3,
                            old_line: 2,
                        },
                    },
                    {
                        note: 'New file comment.',
                        position: {
                            position_type: 'text',
                            base_sha: '1111111111111111111111111111111111111111',
                            start_sha: '2222222222222222222222222222222222222222',
                            head_sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                            old_path: 'src/new-file.ts',
                            new_path: 'src/new-file.ts',
                            new_line: 1,
                            old_line: 1,
                        },
                    },
                    {
                        note: 'Pending body.',
                    },
                ],
            },
        );
    });
    it('creates an empty pending review without looking up diff versions', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            ...diffVersionRoutes,
        });

        assert.deepEquals(
            {
                body: (
                    await forge.createReview({
                        pullRequestNumber: 5,
                        commitSha: '4444444444444444444444444444444444444444',
                    })
                ).body,
                paths: requests.map((request) => request.url.pathname),
            },
            {
                body: '',
                paths: [
                    '/api/v4/user',
                ],
            },
        );
    });
    it('rejects a commit that was never the head', async () => {
        await assert.throws(
            createForge(diffVersionRoutes).forge.createReview({
                pullRequestNumber: 5,
                commitSha: '4444444444444444444444444444444444444444',
                comments: [
                    {
                        path: 'src/index.ts',
                        line: 3,
                        body: 'Line comment.',
                    },
                ],
            }),
            {
                matchMessage: 'was never the head',
            },
        );
    });
    it('approves and publishes in one call', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            ...diffVersionRoutes,
            [`POST ${mergeRequestPrefix}/draft_notes/bulk_publish`]: respondNoContent,
            [`POST ${mergeRequestPrefix}/draft_notes`]: respond(createGitlabDraftNote()),
            [`POST ${mergeRequestPrefix}/approve`]: respond({}),
        });

        const review = await forge.createReview({
            pullRequestNumber: 5,
            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            verdict: ReviewVerdict.Approve,
            comments: [
                {
                    path: 'src/index.ts',
                    line: 3,
                    body: 'Line comment.',
                },
            ],
        });

        assert.deepEquals(
            {
                review: selectFrom(review, {
                    id: true,
                    state: true,
                    body: true,
                }),
                posted: requests
                    .filter((request) => request.method === HttpMethod.Post)
                    .map((request) => {
                        return {
                            path: request.url.pathname.replace(projectPrefix, ''),
                            body: request.body,
                        };
                    }),
            },
            {
                review: {
                    id: 'approval/viewer-user',
                    state: ReviewState.Approved,
                    body: '',
                },
                posted: [
                    {
                        path: '/merge_requests/5/approve',
                        body: {
                            sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                        },
                    },
                    {
                        path: '/merge_requests/5/draft_notes',
                        body: {
                            note: 'Line comment.',
                            position: {
                                position_type: 'text',
                                base_sha: '1111111111111111111111111111111111111111',
                                start_sha: '2222222222222222222222222222222222222222',
                                head_sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                                old_path: 'src/old-index.ts',
                                new_path: 'src/index.ts',
                                new_line: 3,
                                old_line: 2,
                            },
                        },
                    },
                    {
                        path: '/merge_requests/5/draft_notes/bulk_publish',
                        body: {},
                    },
                ],
            },
        );
    });
    it('rethrows approval errors other than refusals', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            [`POST ${mergeRequestPrefix}/approve`]: respondStatus(404),
        });

        await assert.throws(
            forge.createReview({
                pullRequestNumber: 5,
                commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                verdict: ReviewVerdict.Approve,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
        assert.isFalse(requests.some((request) => request.url.pathname.includes('draft_notes')));
    });
    it('posts nothing when GitLab refuses the approval', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            ...diffVersionRoutes,
            [`POST ${mergeRequestPrefix}/approve`]: respondStatus(401),
            'POST merge_requests/6/approve': respondStatus(409),
        });
        const approveParams = {
            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            verdict: ReviewVerdict.Approve,
            body: 'Looks good.',
            comments: [
                {
                    path: 'src/index.ts',
                    line: 3,
                    body: 'Line comment.',
                },
            ],
        };

        await assert.throws(
            forge.createReview({
                ...approveParams,
                pullRequestNumber: 5,
            }),
            {
                matchConstructor: ApprovalRefusedError,
                matchMessage: 'GitLab refused to approve merge request !5',
            },
        );
        await assert.throws(
            forge.createReview({
                ...approveParams,
                pullRequestNumber: 6,
                comments: [],
            }),
            {
                matchConstructor: ApprovalRefusedError,
                matchMessage: 'moved past bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            },
        );
        await assert.throws(
            forge.submitPendingReview({
                pullRequestNumber: 6,
                reviewId: 'pending',
                verdict: ReviewVerdict.Approve,
                commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            }),
            {
                matchConstructor: ApprovalRefusedError,
            },
        );
        assert.deepEquals(
            requests
                .filter((request) => request.method === HttpMethod.Post)
                .map((request) => {
                    return {
                        path: request.url.pathname.replace(projectPrefix, ''),
                        body: request.body,
                    };
                }),
            [
                {
                    path: '/merge_requests/5/approve',
                    body: {
                        sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    },
                },
                {
                    path: '/merge_requests/6/approve',
                    body: {
                        sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    },
                },
                {
                    path: '/merge_requests/6/approve',
                    body: {
                        sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    },
                },
            ],
        );
    });
    it('adds comments to the pending review and submits it', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            ...diffVersionRoutes,
            [`GET ${mergeRequestPrefix}/draft_notes`]: respond([
                createGitlabDraftNote({
                    position: {
                        head_sha: '3333333333333333333333333333333333333333',
                        new_path: 'src/index.ts',
                        new_line: 1,
                    },
                }),
            ]),
            [`GET ${mergeRequestPrefix}/versions/400`]: respond({
                diffs: [],
            }),
            [`POST ${mergeRequestPrefix}/draft_notes`]: respond(
                createGitlabDraftNote({
                    id: 303,
                    note: 'Added.',
                }),
            ),
            [`POST ${mergeRequestPrefix}/draft_notes/bulk_publish`]: respondNoContent,
        });

        const added = await forge.addPendingReviewComments({
            pullRequestNumber: 5,
            reviewId: 'pending',
            comments: [
                {
                    path: 'src/index.ts',
                    line: 2,
                    body: 'Added.',
                },
            ],
        });
        const submitted = await forge.submitPendingReview({
            pullRequestNumber: 5,
            reviewId: 'pending',
            verdict: ReviewVerdict.RequestChanges,
            body: 'Please fix.',
        });

        assert.deepEquals(
            {
                added,
                submitted: selectFrom(submitted, {
                    id: true,
                    state: true,
                    body: true,
                }),
                publishBody: requests.find((request) => {
                    return request.url.pathname.endsWith('/bulk_publish');
                })?.body,
                versionRequested: requests.some((request) => {
                    return request.url.pathname.endsWith('/versions/400');
                }),
            },
            {
                added: [
                    {
                        id: '303',
                        path: 'src/index.ts',
                        line: 3,
                        isOutdated: false,
                        body: 'Added.',
                        url: mergeRequestUrl,
                    },
                ],
                submitted: {
                    id: 'reviewer/viewer-user',
                    state: ReviewState.ChangesRequested,
                    body: 'Please fix.',
                },
                publishBody: {
                    note: 'Please fix.',
                    reviewer_state: GitlabReviewerState.RequestedChanges,
                },
                versionRequested: true,
            },
        );
    });
    it('adds comments on the latest version when the pending review has no file comments', async () => {
        const {forge, requests} = createForge({
            ...diffVersionRoutes,
            [`GET ${mergeRequestPrefix}/draft_notes`]: respond([
                createGitlabDraftNote({
                    position: null,
                }),
            ]),
            [`POST ${mergeRequestPrefix}/draft_notes`]: respond(createGitlabDraftNote()),
        });

        await forge.addPendingReviewComments({
            pullRequestNumber: 5,
            reviewId: 'pending',
            comments: [
                {
                    path: 'src/index.ts',
                    line: 3,
                    body: 'Added.',
                },
            ],
        });

        assert.isTrue(requests.some((request) => request.url.pathname.endsWith('/versions/401')));
    });
    it('adds comments to an empty pending review', async () => {
        const {forge} = createForge({
            ...viewerRoute,
            ...diffVersionRoutes,
            [`GET ${mergeRequestPrefix}/draft_notes`]: respond([]),
            [`POST ${mergeRequestPrefix}/draft_notes`]: respond(createGitlabDraftNote()),
        });
        const {id} = await forge.createReview({
            pullRequestNumber: 5,
            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
        });

        assert.isLengthExactly(
            await forge.addPendingReviewComments({
                pullRequestNumber: 5,
                reviewId: id,
                comments: [
                    {
                        path: 'src/index.ts',
                        line: 3,
                        body: 'Added.',
                    },
                ],
            }),
            1,
        );
    });
    it('adds no comments without sending a request', async () => {
        const {forge, requests} = createForge({});

        assert.deepEquals(
            await forge.addPendingReviewComments({
                pullRequestNumber: 5,
                reviewId: 'pending',
                comments: [],
            }),
            [],
        );
        assert.isEmpty(requests);
    });
    it('rejects adding comments when the merge request has no diff versions', async () => {
        const {forge} = createForge({
            [`GET ${mergeRequestPrefix}/versions`]: respond([]),
            [`GET ${mergeRequestPrefix}/draft_notes`]: respond([
                createGitlabDraftNote({
                    position: null,
                }),
            ]),
        });

        await assert.throws(
            forge.addPendingReviewComments({
                pullRequestNumber: 5,
                reviewId: 'pending',
                comments: [
                    {
                        path: 'src/index.ts',
                        line: 3,
                        body: 'Added.',
                    },
                ],
            }),
            {
                matchMessage: 'Commit (latest) was never the head',
            },
        );
    });
    it('rejects reviews that are not the pending review', async () => {
        const {forge} = createForge(emptyReviewRoutes);

        await assert.throws(
            forge.addPendingReviewComments({
                pullRequestNumber: 5,
                reviewId: 'approval/viewer-user',
                comments: [],
            }),
            {
                matchMessage: "isn't the current user's pending review",
            },
        );
        await assert.throws(
            forge.submitPendingReview({
                pullRequestNumber: 5,
                reviewId: 'approval/viewer-user',
                verdict: ReviewVerdict.Comment,
            }),
            {
                matchMessage: "isn't the current user's pending review",
            },
        );
    });
});

describe(`${GitlabForge.name} pull request writes`, () => {
    it('comments on and updates the merge request', async () => {
        const {forge, requests} = createForge({
            [`POST ${mergeRequestPrefix}/notes`]: respond(createGitlabNote()),
            [`PUT ${mergeRequestPrefix}`]: respond(
                createGitlabMergeRequest({
                    title: 'New title',
                }),
            ),
        });

        assert.deepEquals(
            {
                comment: await forge.createIssueComment({
                    pullRequestNumber: 5,
                    body: 'A comment.',
                }),
                title: (
                    await forge.updatePullRequest({
                        pullRequestNumber: 5,
                        title: 'New title',
                        body: 'New body.',
                    })
                ).title,
                bodies: requests.map((request) => request.body),
            },
            {
                comment: {
                    id: '501',
                    author: {
                        username: 'example-user',
                        displayName: 'Example User',
                        avatarUrl: 'https://gitlab.example.com/uploads/avatar.png',
                        profileUrl: 'https://gitlab.example.com/example-user',
                        isBot: false,
                    },
                    body: 'A comment.',
                    url: `${mergeRequestUrl}#note_501`,
                    createdAt: createUtcFullDate('2026-10-30T10:00:00.000Z'),
                },
                title: 'New title',
                bodies: [
                    {
                        body: 'A comment.',
                    },
                    {
                        title: 'New title',
                        description: 'New body.',
                    },
                ],
            },
        );
    });
    /** Answers a merge request update with the users it was given, like GitLab with no limit. */
    function respondWithSavedUsers(keptCount = Infinity): MockRouteHandler {
        return (url, body) => {
            const {assignee_ids = [], reviewer_ids = []} = assertWrapValidShape(
                body,
                userIdsBodyShape,
            );

            return respond({
                assignees: assignee_ids.slice(0, keptCount).map((id) => {
                    return {
                        id,
                    };
                }),
                reviewers: reviewer_ids.slice(0, keptCount).map((id) => {
                    return {
                        id,
                    };
                }),
            })();
        };
    }

    it('adds assignees and reviewers to the existing ones', async () => {
        const {forge, requests} = createForge({
            [`GET ${mergeRequestPrefix}`]: respond(createGitlabMergeRequestDetails()),
            'GET /users'(url) {
                return respond(
                    url.searchParams.username?.[0] === 'missing-user'
                        ? []
                        : [
                              {
                                  id: url.searchParams.username?.[0] === 'new-user' ? 203 : 201,
                              },
                          ],
                )();
            },
            [`PUT ${mergeRequestPrefix}`]: respondWithSavedUsers(),
        });

        await forge.addAssignees({
            pullRequestNumber: 5,
            usernames: [
                'new-user',
                'existing-user',
            ],
        });
        await forge.requestReviewers({
            pullRequestNumber: 5,
            usernames: [
                'new-user',
            ],
        });
        await forge.requestReviewers({
            pullRequestNumber: 5,
        });

        assert.deepEquals(
            requests
                .filter((request) => request.method === HttpMethod.Put)
                .map((request) => request.body),
            [
                {
                    assignee_ids: [
                        203,
                        201,
                    ],
                },
                {
                    reviewer_ids: [
                        203,
                        202,
                    ],
                },
                {
                    reviewer_ids: [
                        202,
                    ],
                },
            ],
        );
        await assert.throws(
            forge.addAssignees({
                pullRequestNumber: 5,
                usernames: [
                    'missing-user',
                ],
            }),
            {
                matchMessage: "GitLab has no user named 'missing-user'",
            },
        );
        await assert.throws(
            forge.requestReviewers({
                pullRequestNumber: 5,
                teamSlugs: [
                    'example-team',
                ],
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
    });
    it('throws when GitLab drops a requested user', async () => {
        const {forge} = createForge({
            [`GET ${mergeRequestPrefix}`]: respond(createGitlabMergeRequestDetails()),
            'GET /users'(url) {
                return respond([
                    {
                        id: url.searchParams.username?.[0] === 'first-user' ? 203 : 204,
                    },
                ])();
            },
            [`PUT ${mergeRequestPrefix}`]: respondWithSavedUsers(1),
        });

        await assert.throws(
            forge.addAssignees({
                pullRequestNumber: 5,
                usernames: [
                    'first-user',
                    'second-user',
                ],
            }),
            {
                matchMessage: "GitLab didn't add second-user to the assignees",
            },
        );
    });
});

describe(`${GitlabForge.name} pull request details and threads`, () => {
    const threadNote = createGitlabNote({
        id: 510,
        type: 'DiffNote',
        body: 'Thread start.',
        resolvable: true,
        resolved: false,
        position: {
            head_sha: '3333333333333333333333333333333333333333',
            old_path: 'src/index.ts',
            new_path: null,
            new_line: null,
        },
    });

    const detailsRoutes: Readonly<Record<string, MockRouteHandler>> = {
        ...viewerRoute,
        ...emptyReviewRoutes,
        [`GET ${mergeRequestPrefix}`]: respond(
            createGitlabMergeRequestDetails({
                detailed_merge_status: 'checking',
                user: {
                    can_merge: false,
                },
            }),
        ),
        'GET /projects/10/pipelines/77/jobs': respond([
            createGitlabJob({
                status: 'failed',
                allow_failure: true,
            }),
            createGitlabJob({
                name: 'deploy',
                status: 'manual',
            }),
            createGitlabJob({
                name: 'build',
                status: 'some-future-status',
            }),
        ]),
        [`GET ${mergeRequestPrefix}/discussions`]: respond([
            createGitlabDiscussion(),
            createGitlabDiscussion({
                id: 'system-discussion',
                notes: [
                    createGitlabNote({
                        id: 520,
                        system: true,
                        body: 'marked this merge request as **ready**',
                        created_at: '2026-10-31T10:00:00.000Z',
                    }),
                ],
            }),
            createGitlabDiscussion({
                id: 'thread-discussion',
                individual_note: false,
                notes: [
                    threadNote,
                    createGitlabNote({
                        id: 511,
                        type: 'DiffNote',
                        body: 'Reply.',
                        resolvable: true,
                        resolved: false,
                    }),
                    createGitlabNote({
                        id: 512,
                        system: true,
                    }),
                ],
            }),
            createGitlabDiscussion({
                id: 'general-thread',
                individual_note: false,
                notes: [
                    createGitlabNote({
                        id: 530,
                        type: 'DiscussionNote',
                        resolvable: true,
                        resolved: true,
                    }),
                ],
            }),
        ]),
        'POST /api/graphql': respondIncludeQuery(undefined, (url, body) => {
            const isFirstPage = !assertWrapValidShape(body, graphqlBodyShape).variables.after;

            return respond(
                createGitlabNoteAwardsData({
                    hasNextPage: isFirstPage,
                    notes: isFirstPage
                        ? [
                              {
                                  id: 'gid://gitlab/Note/501',
                                  awardEmoji: [
                                      'thumbsup',
                                      'thumbsup',
                                      'custom-emoji',
                                  ].map((name, index) => {
                                      return {
                                          name,
                                          user: {
                                              username: index ? 'viewer-user' : 'example-user',
                                          },
                                      };
                                  }),
                              },
                          ]
                        : [
                              {
                                  id: 'gid://gitlab/DiffNote/510',
                                  awardEmoji: [],
                              },
                          ],
                }),
            )();
        }),
    };

    it('keeps the rate limit from a GraphQL response', async () => {
        const {forge} = createForge({
            ...detailsRoutes,
            async 'POST /api/graphql'(url, body) {
                const response = await assertWrap.isDefined(detailsRoutes['POST /api/graphql'])(
                    url,
                    body,
                );
                return Response.json(await response.json(), {
                    headers: {
                        'ratelimit-limit': '2000',
                        'ratelimit-remaining': '1500',
                    },
                });
            },
        });
        await forge.getPullRequestDetails({
            pullRequestNumber: 5,
        });

        assert.deepEquals(await forge.getRateLimit(), {
            limit: 2000,
            remaining: 1500,
            resetAt: undefined,
        });
    });
    it('gets the merge request details', async () => {
        const {forge} = createForge(detailsRoutes);
        const details = assertWrap.isDefined(
            await forge.getPullRequestDetails({
                pullRequestNumber: 5,
                ignoredCheckNames: [
                    'deploy',
                ],
            }),
        );

        assert.deepEquals(
            {
                ...selectFrom(details, {
                    pullRequest: {
                        labels: true,
                        checkSummary: {
                            counts: true,
                        },
                        reviewRequests: true,
                        latestVerdicts: true,
                        viewerReviewStatus: {
                            action: true,
                        },
                        reviewGate: true,
                        threadCounts: true,
                        diffStats: true,
                        commitCount: true,
                        mergeStatus: true,
                        markedReadyAt: true,
                    },
                    reviews: true,
                    comments: true,
                }),
                checkStates: details.checks.map((check) => check.state),
                threads: details.threads.map((thread) => {
                    return {
                        ...selectFrom(thread, {
                            id: true,
                            path: true,
                            line: true,
                            isResolved: true,
                            isOutdated: true,
                            canToggleResolved: true,
                        }),
                        commentIds: thread.comments.map((comment) => comment.id),
                    };
                }),
            },
            {
                pullRequest: {
                    labels: [],
                    checkSummary: {
                        counts: {
                            success: 0,
                            failure: 0,
                            pending: 1,
                            neutral: 1,
                        },
                    },
                    reviewRequests: [],
                    latestVerdicts: [],
                    viewerReviewStatus: {
                        action: ViewerReviewAction.NotInvolved,
                    },
                    reviewGate: {
                        state: ReviewGateState.NotRequired,
                        approvalsRequired: 0,
                        approvalsLeft: 0,
                    },
                    threadCounts: {
                        resolved: 1,
                        total: 2,
                    },
                    diffStats: {
                        additions: 10,
                        deletions: 4,
                        changedFiles: 2,
                    },
                    commitCount: 3,
                    mergeStatus: {
                        canMerge: undefined,
                        blockers: [],
                    },
                    markedReadyAt: createUtcFullDate('2026-10-31T10:00:00.000Z'),
                },
                reviews: [],
                comments: [
                    {
                        id: '501',
                        author: {
                            username: 'example-user',
                            displayName: 'Example User',
                            avatarUrl: 'https://gitlab.example.com/uploads/avatar.png',
                            profileUrl: 'https://gitlab.example.com/example-user',
                            isBot: false,
                        },
                        body: 'A comment.',
                        url: `${mergeRequestUrl}#note_501`,
                        createdAt: createUtcFullDate('2026-10-30T10:00:00.000Z'),
                        reactions: [
                            {
                                reaction: Reaction.ThumbsUp,
                                count: 2,
                                hasViewerReacted: true,
                            },
                        ],
                    },
                ],
                checkStates: [
                    CheckState.Neutral,
                    CheckState.Failure,
                    CheckState.Pending,
                ],
                threads: [
                    {
                        id: 'thread-discussion',
                        path: 'src/index.ts',
                        line: undefined,
                        isResolved: false,
                        isOutdated: true,
                        canToggleResolved: false,
                        commentIds: [
                            '510',
                            '511',
                        ],
                    },
                    {
                        id: 'general-thread',
                        path: '',
                        line: undefined,
                        isResolved: true,
                        isOutdated: false,
                        canToggleResolved: false,
                        commentIds: [
                            '530',
                        ],
                    },
                ],
            },
        );
    });
    it('adds author roles, reaction users, and review request details', async () => {
        const {forge} = createForge({
            ...detailsRoutes,
            [`GET ${mergeRequestPrefix}/reviewers`]: respond([
                createGitlabReviewer(),
            ]),
            [`GET ${mergeRequestPrefix}/discussions`]: respond([
                createGitlabDiscussion(),
                createGitlabDiscussion({
                    id: 'request-discussion',
                    notes: [
                        createGitlabNote({
                            id: 540,
                            system: true,
                            body: 'requested review from @reviewer-user',
                            author: createGitlabUser({
                                id: 303,
                                username: 'requester-user',
                            }),
                            created_at: '2026-10-29T09:00:00.000Z',
                        }),
                    ],
                }),
            ]),
            [`GET ${mergeRequestPrefix}/approvals`]: respond({
                approved_by: [
                    {
                        user: createGitlabUser({
                            id: 202,
                            username: 'reviewer-user',
                        }),
                        approved_at: '2026-10-29T10:00:00.000Z',
                    },
                ],
            }),
            'GET members/all/101': respond({
                access_level: 50,
            }),
            'GET members/all/202': respond({
                access_level: 30,
            }),
            'GET members/all/100': respondStatus(404),
            'GET /users': respond([
                {
                    id: 100,
                },
            ]),
        });
        const details = assertWrap.isDefined(
            await forge.getPullRequestDetails({
                pullRequestNumber: 5,
                include: {
                    [ItemInclude.AuthorRoles]: true,
                    [ItemInclude.ReactionUsers]: true,
                },
            }),
        );

        assert.deepEquals(
            {
                pullRequestRole: details.pullRequest.authorRole,
                commentRole: details.comments[0]?.authorRole,
                reactionUsers: details.comments[0]?.reactions[0]?.users.map(
                    (user) => user.username,
                ),
                request: selectFrom(assertWrap.isDefined(details.pullRequest.reviewRequests[0]), {
                    requestedBy: {
                        username: true,
                    },
                    requestedAt: true,
                }),
            },
            {
                pullRequestRole: AuthorRole.Owner,
                commentRole: AuthorRole.Owner,
                reactionUsers: [
                    'example-user',
                    'viewer-user',
                ],
                request: {
                    requestedBy: {
                        username: 'requester-user',
                    },
                    requestedAt: createUtcFullDate('2026-10-29T09:00:00.000Z'),
                },
            },
        );
    });
    it('adds author roles and reaction users to listed threads', async () => {
        const {forge} = createForge({
            ...detailsRoutes,
            'GET members/all/101': respond({
                access_level: 50,
            }),
        });
        const threads = await forge.listReviewThreads({
            pullRequestNumber: 5,
            include: {
                [ItemInclude.AuthorRoles]: true,
                [ItemInclude.ReactionUsers]: true,
            },
        });

        assert.deepEquals(
            threads.items.flatMap((thread) => {
                return thread.comments.map((comment) => comment.authorRole);
            }),
            [
                AuthorRole.Owner,
                AuthorRole.Owner,
                AuthorRole.Owner,
            ],
        );
    });
    it('lists threads that the author can resolve', async () => {
        const {forge} = createForge({
            ...detailsRoutes,
            [`GET ${mergeRequestPrefix}`]: respond(
                createGitlabMergeRequestDetails({
                    sha: null,
                    head_pipeline: null,
                    detailed_merge_status: 'conflict',
                    author: createGitlabUser({
                        username: 'viewer-user',
                    }),
                }),
            ),
        });

        assert.deepEquals(
            {
                threads: (
                    await forge.listReviewThreads({
                        pullRequestNumber: 5,
                        maxCount: 1,
                    })
                ).items.map((thread) => {
                    return selectFrom(thread, {
                        id: true,
                        canToggleResolved: true,
                    });
                }),
                mergeStatus: (
                    await forge.getPullRequestDetails({
                        pullRequestNumber: 5,
                    })
                )?.pullRequest.mergeStatus,
            },
            {
                threads: [
                    {
                        id: 'thread-discussion',
                        canToggleResolved: true,
                    },
                ],
                mergeStatus: {
                    canMerge: false,
                    blockers: [
                        MergeBlocker.Conflicts,
                    ],
                },
            },
        );
    });
    it('lists conversation comments without reactions', async () => {
        const {forge} = createForge(detailsRoutes);

        assert.deepEquals(
            (
                await forge.listIssueComments({
                    pullRequestNumber: 5,
                })
            ).items.map((comment) => comment.id),
            [
                '501',
            ],
        );
    });
    it('leaves out reactions that GraphQL has no project for', async () => {
        const {forge} = createForge({
            ...detailsRoutes,
            'POST /api/graphql': respond({
                data: {
                    project: null,
                },
            }),
        });

        assert.deepEquals(
            (
                await forge.listReviewThreads({
                    pullRequestNumber: 5,
                })
            ).items.flatMap((thread) => thread.comments.map((comment) => comment.reactions)),
            [
                [],
                [],
                [],
            ],
        );
    });
    it('reads reactions that GraphQL cut short through REST', async () => {
        const {forge, requests} = createForge({
            ...detailsRoutes,
            'POST /api/graphql': respondIncludeQuery(
                undefined,
                respond(
                    createGitlabNoteAwardsData({
                        hasNextPage: false,
                        hasMoreNotes: true,
                        notes: [
                            {
                                id: 'gid://gitlab/Note/501',
                                hasMoreAwards: true,
                                awardEmoji: [],
                            },
                            {
                                id: 'gid://gitlab/DiffNote/510',
                                awardEmoji: [],
                            },
                        ],
                    }),
                ),
            ),
            [`GET ${mergeRequestPrefix}/notes/501/award_emoji`]: respond([
                createGitlabAwardEmoji({
                    name: 'rocket',
                }),
            ]),
            [`GET ${mergeRequestPrefix}/notes/511/award_emoji`]: respond([
                createGitlabAwardEmoji({
                    name: 'eyes',
                }),
            ]),
            [`GET ${mergeRequestPrefix}/notes/530/award_emoji`]: respond([]),
        });
        const details = assertWrap.isDefined(
            await forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
        );

        assert.deepEquals(
            {
                commentReactions: details.comments.map((comment) => {
                    return comment.reactions.map((reaction) => reaction.reaction);
                }),
                threadReactions: details.threads.map((thread) => {
                    return thread.comments.map((comment) => {
                        return comment.reactions.map((reaction) => reaction.reaction);
                    });
                }),
                restNoteIds: requests
                    .filter((request) => request.url.pathname.endsWith('/award_emoji'))
                    .map((request) => request.url.pathname.split('/').at(-2)),
            },
            {
                commentReactions: [
                    [
                        Reaction.Rocket,
                    ],
                ],
                threadReactions: [
                    [
                        [],
                        [
                            Reaction.Eyes,
                        ],
                    ],
                    [
                        [],
                    ],
                ],
                /** 510 came back whole, and system notes have no reactions to read. */
                restNoteIds: [
                    '501',
                    '511',
                    '530',
                ],
            },
        );
    });
    it("reads a fork's pipeline jobs from the fork and only hides a missing merge request", async () => {
        const {forge, requests} = createForge({
            ...detailsRoutes,
            [`GET ${mergeRequestPrefix}`]: respond(
                createGitlabMergeRequestDetails({
                    source_project_id: 99,
                    head_pipeline: {
                        id: 77,
                        project_id: 99,
                    },
                }),
            ),
            'GET /projects/99/pipelines/77/jobs': respondStatus(404),
        });

        await assert.throws(
            forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
        assert.isTrue(
            requests.some((request) => {
                return request.url.pathname === '/api/v4/projects/99/pipelines/77/jobs';
            }),
        );
    });
    it('throws GraphQL errors', async () => {
        const {forge} = createForge({
            ...detailsRoutes,
            'POST /api/graphql': respond({
                errors: [
                    {
                        message: 'Query has complexity of 300, which exceeds max complexity of 250',
                    },
                ],
            }),
        });

        await assert.throws(
            forge.listReviewThreads({
                pullRequestNumber: 5,
            }),
            {
                matchConstructor: GitlabGraphqlError,
                matchMessage: 'GitLab GraphQL request failed:\nQuery has complexity',
            },
        );
    });
    it('returns undefined details for a missing merge request and rethrows other errors', async () => {
        const {forge} = createForge({
            ...viewerRoute,
            [`GET ${mergeRequestPrefix}`]: respondStatus(404),
            'GET merge_requests/6': respondStatus(400),
        });

        assert.isUndefined(
            await forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
        );
        await assert.throws(
            forge.getPullRequestDetails({
                pullRequestNumber: 6,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
});

describe(`${GitlabForge.name} thread and reaction writes`, () => {
    it('replies to and resolves a thread', async () => {
        const {forge, requests} = createForge({
            [`POST ${mergeRequestPrefix}/discussions/thread-discussion/notes`]: respond(
                createGitlabNote({
                    id: 540,
                    type: 'DiffNote',
                    body: 'Reply.',
                }),
            ),
            [`PUT ${mergeRequestPrefix}/discussions/thread-discussion`]: respond({}),
        });

        const reply = await forge.replyToThread({
            pullRequestNumber: 5,
            threadId: 'thread-discussion',
            body: 'Reply.',
        });
        await forge.setThreadResolved({
            pullRequestNumber: 5,
            threadId: 'thread-discussion',
            isResolved: true,
        });

        assert.deepEquals(
            {
                reply: selectFrom(reply, {
                    id: true,
                    reactions: true,
                }),
                bodies: requests.map((request) => request.body),
            },
            {
                reply: {
                    id: '540',
                    reactions: [],
                },
                bodies: [
                    {
                        body: 'Reply.',
                    },
                    {
                        resolved: true,
                    },
                ],
            },
        );
    });
    it('only adds or removes the viewer reaction when needed', async () => {
        const awardsPath = `${mergeRequestPrefix}/notes/501/award_emoji`;
        const {forge, requests} = createForge({
            ...viewerRoute,
            [`GET ${awardsPath}`]: respond([
                createGitlabAwardEmoji({
                    id: 610,
                    name: 'eyes',
                    user: createGitlabUser({
                        username: 'viewer-user',
                    }),
                }),
                createGitlabAwardEmoji({
                    id: 611,
                    name: 'rocket',
                }),
            ]),
            [`POST ${awardsPath}`]: respond(createGitlabAwardEmoji()),
            [`DELETE ${awardsPath}/610`]: respondNoContent,
        });

        await Promise.all(
            [
                {
                    reaction: Reaction.Eyes,
                    hasReacted: true,
                },
                {
                    reaction: Reaction.Eyes,
                    hasReacted: false,
                },
                {
                    reaction: Reaction.Rocket,
                    hasReacted: true,
                },
                {
                    reaction: Reaction.Rocket,
                    hasReacted: false,
                },
            ].map(async ({reaction, hasReacted}) => {
                await forge.setReaction({
                    pullRequestNumber: 5,
                    commentId: '501',
                    reaction,
                    hasReacted,
                });
            }),
        );

        assert.deepEquals(
            requests
                .filter((request) => request.method !== HttpMethod.Get)
                .map((request) => {
                    return {
                        method: request.method,
                        path: request.url.pathname.replace(projectPrefix, ''),
                        body: request.body,
                    };
                }),
            [
                {
                    method: HttpMethod.Delete,
                    path: '/merge_requests/5/notes/501/award_emoji/610',
                    body: undefined,
                },
                {
                    method: HttpMethod.Post,
                    path: '/merge_requests/5/notes/501/award_emoji',
                    body: {
                        name: 'rocket',
                    },
                },
            ],
        );
    });
});

describe(`${GitlabForge.name} merging`, () => {
    /** Reads the merge request and project, where the project's squash setting is `squashOption`. */
    function createMergeRoutes(squashOption = 'default_off') {
        return {
            'GET /project': respond({
                squash_option: squashOption,
            }),
            [`GET ${mergeRequestPrefix}`]: respond(createGitlabMergeRequestDetails()),
            'GET merge_requests/6': respond(
                createGitlabMergeRequestDetails({
                    iid: 6,
                }),
            ),
            'GET merge_requests/7': respond(
                createGitlabMergeRequestDetails({
                    iid: 7,
                }),
            ),
        };
    }

    it('merges and squashes with the expected head', async () => {
        const {forge, requests} = createForge({
            ...createMergeRoutes(),
            [`PUT ${mergeRequestPrefix}/merge`]: respond({}),
        });

        await forge.mergePullRequest({
            pullRequestNumber: 5,
            method: MergeMethod.Merge,
            commitTitle: 'Merge title',
            commitMessage: 'Merge message.',
            expectedHeadSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
        });
        await forge.mergePullRequest({
            pullRequestNumber: 5,
            method: MergeMethod.Squash,
        });

        assert.deepEquals(
            requests
                .filter((request) => request.method === HttpMethod.Put)
                .map((request) => request.body),
            [
                {
                    squash: false,
                    merge_commit_message: 'Merge title\n\nMerge message.',
                    sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                },
                {
                    squash: true,
                },
            ],
        );
    });
    it("turns off the merge request's own squash before a plain merge", async () => {
        const {forge, requests} = createForge({
            ...createMergeRoutes(),
            [`GET ${mergeRequestPrefix}`]: respond(
                createGitlabMergeRequestDetails({
                    squash: true,
                }),
            ),
            [`PUT ${mergeRequestPrefix}`]: respond({}),
            [`PUT ${mergeRequestPrefix}/merge`]: respond({}),
        });

        await forge.mergePullRequest({
            pullRequestNumber: 5,
            method: MergeMethod.Merge,
        });

        assert.deepEquals(
            requests
                .filter((request) => request.method === HttpMethod.Put)
                .map((request) => {
                    return {
                        path: request.url.pathname.replace(projectPrefix, ''),
                        body: request.body,
                    };
                }),
            [
                {
                    path: '/merge_requests/5',
                    body: {
                        squash: false,
                    },
                },
                {
                    path: '/merge_requests/5/merge',
                    body: {
                        squash: false,
                    },
                },
            ],
        );
    });
    it("throws MergeBlockedError without merging when the project's squash setting forbids the method", async () => {
        const forcedSquashForge = createForge(createMergeRoutes('always'));
        const forbiddenSquashForge = createForge(createMergeRoutes('never'));

        await assert.throws(
            forcedSquashForge.forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: MergeBlockedError,
                matchMessage: "squash setting at 'always'",
            },
        );
        await assert.throws(
            forbiddenSquashForge.forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Squash,
            }),
            {
                matchConstructor: MergeBlockedError,
                matchMessage: "squash setting at 'never'",
            },
        );
        assert.isFalse(
            [
                ...forcedSquashForge.requests,
                ...forbiddenSquashForge.requests,
            ].some((request) => request.method === HttpMethod.Put),
        );
    });
    it("follows the method when it doesn't know the project's squash setting", async () => {
        const {forge, requests} = createForge({
            ...createMergeRoutes('some-future-option'),
            [`PUT ${mergeRequestPrefix}/merge`]: respond({}),
        });

        await forge.mergePullRequest({
            pullRequestNumber: 5,
            method: MergeMethod.Squash,
        });

        assert.deepEquals(
            requests
                .filter((request) => request.method === HttpMethod.Put)
                .map((request) => request.body),
            [
                {
                    squash: true,
                },
            ],
        );
    });
    it('rejects a rebase merge before any request', async () => {
        const {forge, requests} = createForge({});

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Rebase,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        assert.isEmpty(requests);
    });
    it('throws MergeBlockedError when GitLab refuses', async () => {
        const {forge} = createForge({
            ...createMergeRoutes(),
            'GET merge_requests/8': respond(
                createGitlabMergeRequestDetails({
                    iid: 8,
                }),
            ),
            'PUT merge_requests/8/merge': respondStatus(401),
            [`PUT ${mergeRequestPrefix}/merge`]: respondStatus(405, {
                message: '405 Method Not Allowed',
            }),
            'PUT merge_requests/6/merge': respondStatus(409, {
                message: [
                    'SHA does not match HEAD of source branch',
                ],
            }),
            'PUT merge_requests/7/merge': respondStatus(400),
        });

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: MergeBlockedError,
                matchMessage: '405 Method Not Allowed',
            },
        );
        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 6,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: MergeBlockedError,
                matchMessage:
                    "Pull request #6 wasn't merged: its head moved past `expectedHeadSha`.",
            },
        );
        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 7,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 8,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: MergeBlockedError,
                matchMessage: "the current user can't merge it",
            },
        );
    });
    it('merges with branch deletion and auto-merge, and reports a scheduled merge', async () => {
        const routes = {
            ...createMergeRoutes(),
            'GET /project': respond({
                squash_option: 'default_off',
                merge_method: 'ff',
            }),
        };
        const {forge, requests} = createForge({
            ...routes,
            [`PUT ${mergeRequestPrefix}/merge`]: respond({
                state: 'opened',
            }),
        });
        const {forge: mergedForge} = createForge({
            ...routes,
            [`PUT ${mergeRequestPrefix}/merge`]: respond({
                state: 'merged',
            }),
        });
        const {forge: plainForge} = createForge({
            ...routes,
            [`PUT ${mergeRequestPrefix}/merge`]: respond({}),
        });

        assert.deepEquals(
            {
                scheduled: await forge.mergePullRequest({
                    pullRequestNumber: 5,
                    method: MergeMethod.FastForward,
                    isBranchDeletedAfter: true,
                    isAutoMerge: true,
                }),
                autoMerged: await mergedForge.mergePullRequest({
                    pullRequestNumber: 5,
                    method: MergeMethod.FastForward,
                    isAutoMerge: true,
                }),
                plain: await plainForge.mergePullRequest({
                    pullRequestNumber: 5,
                    method: MergeMethod.Merge,
                }),
                body: requests.find((request) => request.method === HttpMethod.Put)?.body,
            },
            {
                scheduled: {
                    isMerged: false,
                },
                autoMerged: {
                    isMerged: true,
                },
                plain: {
                    isMerged: true,
                },
                body: {
                    squash: false,
                    should_remove_source_branch: true,
                    auto_merge: true,
                    merge_when_pipeline_succeeds: true,
                },
            },
        );
    });
    it("throws MergeBlockedError for a fast-forward merge when the project isn't fast-forward only", async () => {
        const {forge, requests} = createForge({
            ...createMergeRoutes(),
        });
        const {forge: mergeCommitForge} = createForge({
            ...createMergeRoutes(),
            'GET /project': respond({
                squash_option: 'default_off',
                merge_method: 'merge',
            }),
        });

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.FastForward,
            }),
            {
                matchConstructor: MergeBlockedError,
                matchMessage: "has its merge method at 'merge'",
            },
        );
        await assert.throws(
            mergeCommitForge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.FastForward,
            }),
            {
                matchConstructor: MergeBlockedError,
            },
        );
        assert.isFalse(requests.some((request) => request.method === HttpMethod.Put));
    });
    it('rethrows merge errors that are not HTTP responses', async () => {
        const {forge} = createForge({
            ...createMergeRoutes(),
            [`PUT ${mergeRequestPrefix}/merge`]() {
                throw new TypeError('fetch failed');
            },
        });

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: TypeError,
                matchMessage: 'fetch failed',
            },
        );
    });
});

describe(`${GitlabForge.name} author roles`, () => {
    function createRoleForge(memberRoutes: Readonly<Record<string, MockRouteHandler>>) {
        return createForge({
            ...viewerRoute,
            [`GET ${mergeRequestPrefix}/discussions`]: respond(
                [
                    201,
                    202,
                    203,
                    204,
                    205,
                    206,
                    207,
                ].map((id) => {
                    return createGitlabDiscussion({
                        id: `discussion-${id}`,
                        notes: [
                            createGitlabNote({
                                id,
                                author: createGitlabUser({
                                    id,
                                    username: `user-${id}`,
                                }),
                            }),
                        ],
                    });
                }),
            ),
            ...memberRoutes,
        });
    }

    it('maps access levels, missing memberships, and refused lookups', async () => {
        const {forge} = createRoleForge({
            'GET members/all/201': respond({
                access_level: 50,
            }),
            'GET members/all/202': respond({
                access_level: 30,
            }),
            'GET members/all/203': respondStatus(404),
            'GET members/all/204': respond({
                access_level: 0,
            }),
            'GET members/all/205': respondStatus(403),
            'GET members/all/206': respondStatus(401),
            'GET members/all/207': respond({
                access_level: 10,
            }),
        });
        const comments = await forge.listIssueComments({
            pullRequestNumber: 5,
            include: {
                [ItemInclude.AuthorRoles]: true,
            },
        });

        assert.deepEquals(
            comments.items.map((comment) => comment.authorRole),
            [
                AuthorRole.Owner,
                AuthorRole.Member,
                AuthorRole.None,
                AuthorRole.None,
                undefined,
                undefined,
                AuthorRole.Member,
            ],
        );
    });
    it('rethrows other lookup errors', async () => {
        const {forge} = createRoleForge({
            'GET members/all/201': respondStatus(400),
            'GET members/all/202': respondStatus(400),
            'GET members/all/203': respondStatus(400),
            'GET members/all/204': respondStatus(400),
            'GET members/all/205': respondStatus(400),
            'GET members/all/206': respondStatus(400),
            'GET members/all/207': respondStatus(400),
        });

        await assert.throws(
            forge.listIssueComments({
                pullRequestNumber: 5,
                include: {
                    [ItemInclude.AuthorRoles]: true,
                },
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it("doesn't look up roles unless asked", async () => {
        const {forge, requests} = createRoleForge({});

        await forge.listIssueComments({
            pullRequestNumber: 5,
        });

        assert.isFalse(requests.some((request) => request.url.pathname.includes('/members/')));
    });
    it('looks the viewer up by name for the role on review comments and reviews', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            ...emptyReviewRoutes,
            [`GET ${mergeRequestPrefix}/draft_notes`]: respond([
                createGitlabDraftNote({
                    position: {
                        head_sha: '3333333333333333333333333333333333333333',
                        new_path: 'src/index.ts',
                        new_line: null,
                    },
                }),
            ]),
            'GET /users': respond([
                {
                    id: 100,
                },
            ]),
            'GET members/all/100': respond({
                access_level: 40,
            }),
        });
        const comments = await forge.listReviewComments({
            pullRequestNumber: 5,
            reviewId: gitlabPendingReviewId,
            include: {
                [ItemInclude.AuthorRoles]: true,
            },
        });
        const reviews = await forge.listReviews({
            pullRequestNumber: 5,
            include: {
                [ItemInclude.AuthorRoles]: true,
            },
        });

        assert.deepEquals(
            {
                commentRoles: comments.items.map((comment) => comment.authorRole),
                reviewRoles: reviews.items.map((review) => review.authorRole),
                userSearches: requests.filter((request) => request.url.pathname.endsWith('/users'))
                    .length,
            },
            {
                commentRoles: [
                    AuthorRole.Member,
                ],
                reviewRoles: [
                    AuthorRole.Member,
                ],
                userSearches: 1,
            },
        );
    });
    it('has no review comment roles to look up without file draft notes', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            ...emptyReviewRoutes,
        });
        const comments = await forge.listReviewComments({
            pullRequestNumber: 5,
            reviewId: gitlabPendingReviewId,
            include: {
                [ItemInclude.AuthorRoles]: true,
            },
        });

        assert.deepEquals(comments.items, []);
        assert.isFalse(requests.some((request) => request.url.pathname.includes('/members/')));
    });
});

describe(`${GitlabForge.name} new methods`, () => {
    it('creates a merge request on the fork, targeting this project', async () => {
        const {forge, requests} = createForge({
            'GET /project': respond({
                id: 77,
            }),
            'POST /projects/fork-owner%2Fexample-repo/merge_requests': respond(
                createGitlabSingleMergeRequest(),
            ),
        });

        await forge.createPullRequest({
            title: 'A title',
            baseBranch: 'main',
            headBranch: 'feature',
            headRepo: {
                host: 'gitlab.example.com',
                owner: 'fork-owner',
                name: 'example-repo',
            },
        });

        assert.deepEquals(
            requests.map((request) => request.body),
            [
                undefined,
                {
                    source_branch: 'feature',
                    target_branch: 'main',
                    title: 'A title',
                    target_project_id: 77,
                },
            ],
        );
    });
    it('creates a merge request, as a draft with a title prefix when asked', async () => {
        const {forge, requests} = createForge({
            'POST merge_requests': respond(createGitlabSingleMergeRequest()),
        });

        await forge.createPullRequest({
            title: 'A title',
            body: 'A body.',
            baseBranch: 'main',
            headBranch: 'feature',
        });
        await forge.createPullRequest({
            title: 'A title',
            baseBranch: 'main',
            headBranch: 'feature',
            isDraft: true,
        });

        assert.deepEquals(
            requests.map((request) => request.body),
            [
                {
                    source_branch: 'feature',
                    target_branch: 'main',
                    title: 'A title',
                    description: 'A body.',
                },
                {
                    source_branch: 'feature',
                    target_branch: 'main',
                    title: 'Draft: A title',
                },
            ],
        );
    });
    it('lists changed files with line counts from the diff stats', async () => {
        const diff = {
            old_path: 'a.txt',
            new_path: 'a.txt',
            a_mode: '100644',
            b_mode: '100644',
            diff: '@@ -1 +1 @@\n-a\n+b\n',
            new_file: false,
            renamed_file: false,
            deleted_file: false,
        };
        const {forge} = createForge({
            [`GET ${mergeRequestPrefix}/diffs`]: respond([
                diff,
                {
                    ...diff,
                    old_path: 'b.bin',
                    new_path: 'b.bin',
                    diff: '',
                },
            ]),
            'POST /api/graphql': respond({
                data: {
                    project: {
                        mergeRequest: {
                            diffStats: [
                                {
                                    path: 'a.txt',
                                    additions: 1,
                                    deletions: 1,
                                },
                            ],
                        },
                    },
                },
            }),
        });

        assert.deepEquals(
            (
                await forge.listChangedFiles({
                    pullRequestNumber: 5,
                })
            ).items.map((file) => {
                return selectFrom(file, {
                    path: true,
                    additions: true,
                    deletions: true,
                    hasLineDiff: true,
                });
            }),
            [
                {
                    path: 'a.txt',
                    additions: 1,
                    deletions: 1,
                    hasLineDiff: true,
                },
                {
                    path: 'b.bin',
                    additions: undefined,
                    deletions: undefined,
                    hasLineDiff: false,
                },
            ],
        );
    });
    it('lists no line counts when GraphQL has no project', async () => {
        const {forge} = createForge({
            [`GET ${mergeRequestPrefix}/diffs`]: respond([]),
            'POST /api/graphql': respond({
                data: {
                    project: null,
                },
            }),
        });

        assert.deepEquals(
            (
                await forge.listChangedFiles({
                    pullRequestNumber: 5,
                })
            ).items,
            [],
        );
    });
    it('renders markdown against the project', async () => {
        const {forge, requests} = createForge({
            'POST /markdown': respond({
                html: '<p>Hi</p>',
            }),
        });

        assert.deepEquals(
            {
                html: await forge.renderMarkdown({
                    text: 'Hi',
                }),
                body: requests[0]?.body,
            },
            {
                html: '<p>Hi</p>',
                body: {
                    text: 'Hi',
                    gfm: true,
                    project: 'example-owner/example-repo',
                },
            },
        );
    });
    it('reads file contents, and handles a missing file and failures', async () => {
        const {forge, requests} = createForge({
            'GET repository/files/docs%2Fa.txt/raw'() {
                return new Response(new TextEncoder().encode('hi'));
            },
            'GET repository/files/missing.txt/raw': respondStatus(404),
            'GET repository/files/unauthorized.txt/raw': respondStatus(401),
            'GET repository/files/broken.txt/raw': respondStatus(400),
        });

        assert.deepEquals(
            (
                await forge.getFileContents({
                    ref: 'main',
                    path: 'docs/a.txt',
                })
            )?.text,
            'hi',
        );
        assert.strictEquals(requests[0]?.url.search, '?ref=main');
        assert.isUndefined(
            await forge.getFileContents({
                ref: 'main',
                path: 'missing.txt',
            }),
        );
        await assert.throws(
            forge.getFileContents({
                ref: 'main',
                path: 'unauthorized.txt',
            }),
            {
                matchConstructor: ForgeAuthError,
            },
        );
        await assert.throws(
            forge.getFileContents({
                ref: 'main',
                path: 'broken.txt',
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('creates a pending review with a whole-file comment', async () => {
        const {forge, requests} = createForge({
            ...viewerRoute,
            ...diffVersionRoutes,
            [`POST ${mergeRequestPrefix}/draft_notes`]: respond(createGitlabDraftNote()),
        });

        await forge.createReview({
            pullRequestNumber: 5,
            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            comments: [
                {
                    path: 'src/index.ts',
                    body: 'File comment.',
                },
            ],
        });

        assert.deepEquals(
            requests
                .filter((request) => request.method === HttpMethod.Post)
                .map((request) => request.body),
            [
                {
                    note: 'File comment.',
                    position: {
                        position_type: 'file',
                        base_sha: '1111111111111111111111111111111111111111',
                        start_sha: '2222222222222222222222222222222222222222',
                        head_sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                        old_path: 'src/old-index.ts',
                        new_path: 'src/index.ts',
                    },
                },
            ],
        );
    });
});

describe(`${GitlabForge.name} findPullRequestForCommit`, () => {
    it('prefers a merged merge request, then an open one, then a closed one', async () => {
        const commitsPath = 'GET repository/commits';
        const {forge} = createForge({
            [`${commitsPath}/merged-sha/merge_requests`]: respond([
                createGitlabMergeRequest({
                    iid: 4,
                }),
                createGitlabMergeRequest({
                    state: GitlabMergeRequestState.Merged,
                }),
            ]),
            [`${commitsPath}/open-sha/merge_requests`]: respond([
                createGitlabMergeRequest({
                    iid: 4,
                    state: GitlabMergeRequestState.Closed,
                }),
                createGitlabMergeRequest(),
            ]),
            [`${commitsPath}/closed-sha/merge_requests`]: respond([
                createGitlabMergeRequest({
                    iid: 4,
                    state: GitlabMergeRequestState.Closed,
                }),
            ]),
            [`${commitsPath}/missing-sha/merge_requests`]: respondStatus(404),
            'GET merge_requests/4': respond(
                createGitlabSingleMergeRequest({
                    iid: 4,
                    state: GitlabMergeRequestState.Closed,
                }),
            ),
            'GET merge_requests/5': respond(createGitlabSingleMergeRequest()),
            [`${commitsPath}/bad-sha/merge_requests`]: respondStatus(400),
        });

        assert.deepEquals(
            await Promise.all(
                [
                    'merged-sha',
                    'open-sha',
                    'closed-sha',
                    'missing-sha',
                ].map(async (commitSha) => {
                    return (
                        await forge.findPullRequestForCommit({
                            commitSha,
                        })
                    )?.number;
                }),
            ),
            [
                5,
                5,
                4,
                undefined,
            ],
        );
        await assert.throws(
            forge.findPullRequestForCommit({
                commitSha: 'bad-sha',
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
});

describe(`${GitlabForge.name} releases`, () => {
    it('gets a release by tag', async () => {
        const {forge} = createForge({
            'GET releases/v1.0.0%2Fbeta': respond(
                createGitlabRelease({
                    name: null,
                    description: null,
                    released_at: null,
                }),
            ),
            'GET releases/missing': respondStatus(404),
            'GET releases/bad': respondStatus(400),
        });

        assert.deepEquals(
            {
                release: await forge.getReleaseByTag({
                    tagName: 'v1.0.0/beta',
                }),
                missing: await forge.getReleaseByTag({
                    tagName: 'missing',
                }),
            },
            {
                release: {
                    id: 'v1.0.0',
                    tagName: 'v1.0.0',
                    name: '',
                    body: '',
                    isDraft: false,
                    isPrerelease: false,
                    url: 'https://gitlab.example.com/example-owner/example-repo/-/releases/v1.0.0',
                    createdAt: createUtcFullDate('2026-10-31T12:00:00.000Z'),
                    publishedAt: undefined,
                },
                missing: undefined,
            },
        );
        await assert.throws(
            forge.getReleaseByTag({
                tagName: 'bad',
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('creates and updates releases', async () => {
        const {forge, requests} = createForge({
            'GET /project': respond({
                default_branch: 'main',
            }),
            'POST releases': respond(createGitlabRelease()),
            'PUT releases/v1.0.0': respond(createGitlabRelease()),
        });

        await forge.createRelease({
            tagName: 'v1.0.0',
        });
        await forge.createRelease({
            tagName: 'v1.0.0',
            targetCommitish: 'release-branch',
            name: 'Version 1.0.0',
            body: 'Release notes.',
        });
        const updated = await forge.updateRelease({
            releaseId: 'v1.0.0',
            name: 'Version 1.0.0',
            isDraft: false,
        });

        assert.deepEquals(
            {
                publishedAt: updated.publishedAt,
                bodies: requests
                    .filter((request) => request.method !== HttpMethod.Get)
                    .map((request) => request.body),
            },
            {
                publishedAt: createUtcFullDate('2026-10-31T12:00:00.000Z'),
                bodies: [
                    {
                        tag_name: 'v1.0.0',
                        ref: 'main',
                        name: 'v1.0.0',
                    },
                    {
                        tag_name: 'v1.0.0',
                        ref: 'release-branch',
                        name: 'Version 1.0.0',
                        description: 'Release notes.',
                    },
                    {
                        name: 'Version 1.0.0',
                    },
                ],
            },
        );
    });
    it('rejects drafts and prereleases', async () => {
        const {forge} = createForge({});

        await assert.throws(
            forge.createRelease({
                tagName: 'v1.0.0',
                isDraft: true,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        await assert.throws(
            forge.updateRelease({
                releaseId: 'v1.0.0',
                isPrerelease: true,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
    });
});

describe(`${GitlabForge.name} unsupported release features`, () => {
    it('rejects isLatest and asset uploads', async () => {
        const {forge, requests} = createForge({});

        await assert.throws(
            forge.createRelease({
                tagName: 'v1.0.0',
                isLatest: true,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        await assert.throws(
            forge.updateRelease({
                releaseId: 'v1.0.0',
                isLatest: false,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        await assert.throws(
            forge.uploadReleaseAsset({
                releaseId: 'v1.0.0',
                name: 'a.txt',
                contents: new Uint8Array(),
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        assert.isLengthExactly(requests, 0);
    });
});

describe(`${GitlabForge.name} CI`, () => {
    it('lists pipelines newest first, filtered by name and ref', async () => {
        const {forge, requests} = createForge({
            'GET pipelines': respond([
                createGitlabPipeline({
                    id: 3,
                }),
                createGitlabPipeline({
                    id: 2,
                    name: 'Other',
                }),
                createGitlabPipeline({
                    id: 1,
                    name: null,
                }),
            ]),
        });

        const everything = await forge.listCiRuns({
            maxCount: 2,
        });
        const named = await forge.listCiRuns({
            workflow: 'Release checks',
            branch: 'main',
        });

        assert.deepEquals(
            {
                everything: everything.items.map((run) => run.id),
                isTruncated: everything.isTruncated,
                named: named.items.map((run) => run.id),
                searches: requests.map((request) => request.url.search),
            },
            {
                everything: [
                    '3',
                    '2',
                ],
                isTruncated: true,
                named: ['3'],
                searches: [
                    '?order_by=id&sort=desc&page=1&per_page=2',
                    '?name=Release%20checks&ref=main&order_by=id&sort=desc&page=1&per_page=100',
                ],
            },
        );
    });
    it("lists a pipeline's jobs in the pipeline's project", async () => {
        const {forge, requests} = createForge({
            'GET pipelines/700/jobs': respond([
                createGitlabJob({
                    status: 'manual',
                    started_at: null,
                    finished_at: null,
                }),
            ]),
        });

        const jobs = await forge.listCiJobs({
            ciRunId: '700',
        });

        assert.deepEquals(
            {
                jobs: jobs.map((job) => {
                    return selectFrom(job, {
                        id: true,
                        ciRunId: true,
                        status: true,
                        conclusion: true,
                    });
                }),
                paths: requests.map((request) => request.url.pathname),
            },
            {
                jobs: [
                    {
                        id: '900',
                        ciRunId: '700',
                        status: CiStatus.Completed,
                        conclusion: CiConclusion.ActionRequired,
                    },
                ],
                paths: [`${projectPrefix}/pipelines/700/jobs`],
            },
        );
    });
    it('deletes a pipeline, retries it, and reads a job log', async () => {
        const {forge, requests} = createForge({
            'DELETE pipelines/700': respondNoContent,
            'POST pipelines/700/retry': respondStatus(201),
            'GET jobs/900/trace'() {
                return new Response(new TextEncoder().encode('Running with gitlab-runner\n'));
            },
        });

        await forge.deleteCiRun({
            ciRunId: '700',
        });
        await forge.rerunFailedJobs({
            ciRunId: '700',
        });
        const log = await forge.getJobLog({
            jobId: '900',
        });

        assert.deepEquals(
            {
                log,
                requests: requests.map((request) => `${request.method} ${request.url.pathname}`),
            },
            {
                log: 'Running with gitlab-runner\n',
                requests: [
                    `DELETE ${projectPrefix}/pipelines/700`,
                    `POST ${projectPrefix}/pipelines/700/retry`,
                    `GET ${projectPrefix}/jobs/900/trace`,
                ],
            },
        );
    });
});

const discussionsPerPage = 100;
const liveDiscussionPageShape = defineShape([
    gitlabDiscussionShape,
]);

const testRepo = (await readTestRepos())[ForgeType.Gitlab];

/**
 * Writes to the real merge request in `.not-committed/test-repos.json`, whose diff adds the 5-line
 * `example.txt`. The last test deletes the current user's comments from it, except their newest
 * thread. It's their own merge request, so they're added as a reviewer first: GitLab only records
 * "reviewed" for reviewers. Approving isn't covered, since a project can forbid approving your own
 * merge request.
 *
 * Gitlab.com allows about 100 requests per user in a short burst, so a whole run stays well under
 * that. GitLab's own event notes can't be deleted, so the merge request's history still grows every
 * run, and only the cleanup reads all of its discussions, activity notes, or comments:
 * `listReviews`, `listReviewThreads`, `getPullRequestDetails`, and the `ReadyAt` include page
 * through those, so mock tests cover them instead. Other tests read only the newest discussions or
 * one discussion by id.
 */
(testRepo ? describe : describe.skip)(`${GitlabForge.name} live writes`, () => {
    const {pullRequestNumber, ...repo} = assertWrap.isDefined(testRepo);

    class LiveGitlabForge extends GitlabForge {
        /**
         * Finds the thread whose first comment is `body` among the newest discussions, which GitLab
         * lists oldest first. That's two pages at most, however long the history is.
         */
        public async findNewestThread({body, headSha}: Readonly<{body: string; headSha: string}>) {
            const {headers} = await this.readDiscussionsPage({
                page: 1,
                perPage: 1,
            });
            const lastPage = Math.ceil(Number(headers.get('x-total')) / discussionsPerPage);
            const pages = await Promise.all(
                [
                    lastPage,
                    lastPage - 1,
                ]
                    .filter((page) => page >= 1)
                    .map(async (page) => {
                        return (
                            await this.readDiscussionsPage({
                                page,
                                perPage: discussionsPerPage,
                            })
                        ).body;
                    }),
            );
            const discussion = pages.flat().find((candidate) => {
                return (
                    isGitlabThread(candidate) && candidate.notes.some((note) => note.body === body)
                );
            });

            return (
                discussion &&
                this.mapDiscussion({
                    discussion,
                    headSha,
                })
            );
        }

        /** Reads one thread by id, instead of listing every thread on the merge request. */
        public async readThread({
            threadId,
            headSha,
        }: Readonly<{threadId: string; headSha: string}>) {
            return this.mapDiscussion({
                discussion: await this.rest({
                    method: HttpMethod.Get,
                    paths: [
                        ...this.mergeRequestPaths(pullRequestNumber),
                        'discussions',
                        threadId,
                    ],
                    responseShape: gitlabDiscussionShape,
                }),
                headSha,
            });
        }

        protected async readDiscussionsPage({
            page,
            perPage,
        }: Readonly<{page: number; perPage: number}>) {
            return await this.request({
                method: HttpMethod.Get,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber),
                    'discussions',
                ],
                search: {
                    page,
                    per_page: perPage,
                },
                responseShape: liveDiscussionPageShape,
                isRetryable: true,
            });
        }

        /** The current user is the merge request's author, so they can resolve its threads. */
        protected mapDiscussion({
            discussion,
            headSha,
        }: Readonly<{
            discussion: Readonly<typeof gitlabDiscussionShape.runtimeType>;
            headSha: string;
        }>) {
            return assertWrap.isDefined(
                mapGitlabReviewThreads({
                    discussions: [
                        {
                            id: discussion.id,
                            notes: discussion.notes
                                .filter((note) => !note.system)
                                .map((note) => {
                                    return {
                                        note,
                                        reactions: [],
                                    };
                                }),
                        },
                    ],
                    headSha,
                    canResolve: true,
                    mergeRequestUrl: this.createMergeRequestUrl(pullRequestNumber),
                })[0],
            );
        }

        /**
         * The current user's notes, except their newest thread, which a test that runs before any
         * test makes a thread still needs. GitLab's own event notes, such as assignments, can't be
         * deleted, so they're left out.
         */
        public async listDeletableNoteIds() {
            const {username} = await this.getCurrentUser();
            const discussions = await this.collectAllRestItems(async ({page, per_page}) => {
                return await this.readDiscussionsPage({
                    page,
                    perPage: per_page,
                });
            });

            const keptThread = discussions.findLast((discussion) => {
                return (
                    isGitlabThread(discussion) && discussion.notes[0]?.author.username === username
                );
            });

            return discussions
                .filter((discussion) => discussion !== keptThread)
                .flatMap((discussion) => discussion.notes)
                .filter((note) => !note.system && note.author.username === username)
                .map((note) => note.id);
        }

        public async deleteNote(noteId: number) {
            await this.rest({
                method: HttpMethod.Delete,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber),
                    'notes',
                    noteId,
                ],
                responseShape: unknownShape(),
            });
        }

        /** Reads one comment's reactions, so polling for a reaction costs one request. */
        public async hasViewerReacted(commentId: string, reaction: Reaction) {
            const [
                viewer,
                awards,
            ] = await Promise.all([
                this.getCurrentUser(),
                this.fetchAwardEmoji(pullRequestNumber, commentId),
            ]);

            return awards.some((award) => {
                return (
                    award.name === gitlabEmojiNames[reaction] &&
                    award.user.username === viewer.username
                );
            });
        }
    }

    const forge = new LiveGitlabForge({
        repo,
        auth: {
            type: AuthType.Cli,
        },
        fetch: createSpacedFetch(),
    });
    const testPath = 'example.txt';
    /** Marks what this run wrote, since earlier runs left the same kinds of comments and reviews. */
    const runId = toUtcIsoString(getNowInUtcTimezone());
    /** Filled in by earlier tests for later ones, instead of reading it again. */
    const reused: PartialWithUndefined<{
        headSha: string;
        issueCommentId: string;
        testThread: ReviewThreadWithAnyIncludes;
    }> = {};

    it('comments on and updates the merge request', async () => {
        const body = `Used by forge-adapter tests. Keep open. Last run: ${runId}`;

        reused.issueCommentId = (
            await forge.createIssueComment({
                pullRequestNumber,
                body: 'forge-adapter issue comment test.',
            })
        ).id;
        const updatedPullRequest = await forge.updatePullRequest({
            pullRequestNumber,
            body,
        });
        reused.headSha = updatedPullRequest.headSha;

        assert.deepEquals(
            {
                ...selectFrom(updatedPullRequest, {
                    body: true,
                    baseRepo: true,
                }),
                hasRateLimit: !!(await forge.getRateLimit()),
            },
            {
                body,
                baseRepo: {
                    host: forge.host,
                    owner: repo.owner,
                    name: repo.name,
                },
                hasRateLimit: true,
            },
        );
    });
    it('assigns the current user, requests their review, and finds the merge request with every include in a search', async () => {
        const {username} = await forge.getCurrentUser();

        await forge.addAssignees({
            pullRequestNumber,
            usernames: [
                username,
            ],
        });
        await forge.requestReviewers({
            pullRequestNumber,
            usernames: [
                username,
            ],
        });

        /** Every include shares one GraphQL query. */
        const [item] = (
            await forge.searchPullRequests({
                isAssigned: true,
                state: PullRequestState.Open,
                sort: PullRequestSort.UpdatedDescending,
                maxCount: 1,
                include: {
                    [PullRequestInclude.Checks]: true,
                    [PullRequestInclude.Reviews]: true,
                    [PullRequestInclude.Threads]: true,
                    [PullRequestInclude.DiffStats]: true,
                    [PullRequestInclude.MergeStatus]: true,
                },
            })
        ).items;

        assert.deepEquals(
            {
                number: item?.number,
                owner: item?.baseRepo.owner,
                name: item?.baseRepo.name,
                hasThreads: !!item?.threadCounts.total,
                diffStats: item?.diffStats,
                commitCount: item?.commitCount,
                reviewGateState: item?.reviewGate.state,
                hasMergeStatus: !!item?.mergeStatus.blockers,
                hasCheckSummary: !!item?.checkSummary.counts,
            },
            {
                number: pullRequestNumber,
                owner: repo.owner,
                name: repo.name,
                hasThreads: true,
                diffStats: {
                    additions: 5,
                    deletions: 0,
                    changedFiles: 1,
                },
                commitCount: 1,
                /** Gitlab.com Free has no approval rules. */
                reviewGateState: ReviewGateState.NotRequired,
                hasMergeStatus: true,
                hasCheckSummary: true,
            },
        );
    });
    it('builds and submits a pending review', async () => {
        const commitSha = assertWrap.isDefined(reused.headSha);

        if (
            (
                await forge.listReviewComments({
                    pullRequestNumber,
                    reviewId: gitlabPendingReviewId,
                })
            ).items.length
        ) {
            await forge.submitPendingReview({
                pullRequestNumber,
                reviewId: gitlabPendingReviewId,
                verdict: ReviewVerdict.Comment,
                body: 'Leftover from a failed forge-adapter test run.',
            });
        }

        const pendingReview = await forge.createReview({
            pullRequestNumber,
            commitSha,
            comments: [
                {
                    path: testPath,
                    line: 2,
                    body: 'forge-adapter pending review comment test.',
                },
            ],
        });
        const addedComments = await forge.addPendingReviewComments({
            pullRequestNumber,
            reviewId: pendingReview.id,
            comments: [
                {
                    path: testPath,
                    line: 3,
                    body: 'forge-adapter added review comment test.',
                },
            ],
        });
        const comments = await forge.listReviewComments({
            pullRequestNumber,
            reviewId: pendingReview.id,
        });
        const submittedReview = await forge.submitPendingReview({
            pullRequestNumber,
            reviewId: pendingReview.id,
            verdict: ReviewVerdict.Comment,
            body: 'forge-adapter submitted review test.',
        });
        const leftoverComments = await forge.listReviewComments({
            pullRequestNumber,
            reviewId: gitlabPendingReviewId,
        });

        assert.deepEquals(
            {
                pendingState: pendingReview.state,
                addedCommentLines: addedComments.map((comment) => comment.line),
                commentLines: comments.items.map((comment) => comment.line).toSorted(),
                submittedState: submittedReview.state,
                leftoverCommentCount: leftoverComments.items.length,
            },
            {
                pendingState: ReviewState.Pending,
                addedCommentLines: [
                    3,
                ],
                commentLines: [
                    2,
                    3,
                ],
                submittedState: ReviewState.Commented,
                /** Submitting publishes every draft comment. */
                leftoverCommentCount: 0,
            },
        );
    });
    it('creates a submitted review in one call and finds its thread', async () => {
        const headSha = assertWrap.isDefined(reused.headSha);
        const commentBody = `forge-adapter one-call review comment test ${runId}.`;
        const review = await forge.createReview({
            pullRequestNumber,
            commitSha: headSha,
            verdict: ReviewVerdict.Comment,
            body: `forge-adapter one-call review test ${runId}.`,
            comments: [
                {
                    path: testPath,
                    line: 1,
                    body: commentBody,
                },
            ],
        });
        reused.testThread = await forge.findNewestThread({
            body: commentBody,
            headSha,
        });

        assert.deepEquals(
            {
                reviewState: review.state,
                thread: reused.testThread && {
                    ...selectFrom(reused.testThread, {
                        path: true,
                        line: true,
                        isResolved: true,
                        isOutdated: true,
                        canToggleResolved: true,
                    }),
                    commentBodies: reused.testThread.comments.map((comment) => comment.body),
                },
            },
            {
                reviewState: ReviewState.Commented,
                thread: {
                    path: testPath,
                    line: 1,
                    isResolved: false,
                    isOutdated: false,
                    canToggleResolved: true,
                    commentBodies: [
                        commentBody,
                    ],
                },
            },
        );
    });
    it('replies to, resolves, and unresolves a review thread', async () => {
        const thread = assertWrap.isDefined(reused.testThread);
        const headSha = assertWrap.isDefined(reused.headSha);
        const reply = await forge.replyToThread({
            pullRequestNumber,
            threadId: thread.id,
            body: 'forge-adapter thread reply test.',
        });

        async function setAndRead(isResolved: boolean) {
            await forge.setThreadResolved({
                pullRequestNumber,
                threadId: thread.id,
                isResolved,
            });
            return await forge.readThread({
                threadId: thread.id,
                headSha,
            });
        }

        const resolvedThread = await setAndRead(true);

        assert.deepEquals(
            {
                hasReply: resolvedThread.comments.some((comment) => comment.id === reply.id),
                resolved: resolvedThread.isResolved,
                unresolved: (await setAndRead(false)).isResolved,
            },
            {
                hasReply: true,
                resolved: true,
                unresolved: false,
            },
        );
    });
    it('adds and removes a reaction on a review comment', async () => {
        const commentId = assertWrap.isDefined(
            assertWrap.isDefined(reused.testThread).comments[0],
        ).id;

        async function setAndWait(hasReacted: boolean) {
            await forge.setReaction({
                pullRequestNumber,
                commentId,
                reaction: Reaction.Eyes,
                hasReacted,
            });
            await waitUntil.isTrue(
                async () => {
                    return (await forge.hasViewerReacted(commentId, Reaction.Eyes)) === hasReacted;
                },
                {
                    interval: {
                        seconds: 3,
                    },
                    timeout: {
                        seconds: 30,
                    },
                },
                `The reaction never became ${hasReacted ? 'added' : 'removed'}.`,
            );
        }

        await setAndWait(true);
        await setAndWait(false);
    });
    it('deletes all but its newest thread from the merge request', async () => {
        await Promise.all(
            (await forge.listDeletableNoteIds()).map(async (noteId) => {
                await forge.deleteNote(noteId);
            }),
        );

        assert.isEmpty(await forge.listDeletableNoteIds());
    });
});

/**
 * Creates its own base branch, head branch, and merge request, merges them, and removes them, so it
 * never touches the shared merge request above.
 */
(testRepo ? describe : describe.skip)(`${GitlabForge.name} live branch lifecycle`, () => {
    const {pullRequestNumber: _sharedNumber, ...repo} = assertWrap.isDefined(testRepo);
    const forge = new GitlabForge({
        repo,
        auth: {
            type: AuthType.Cli,
        },
        fetch: createSpacedFetch(),
    });
    const runId = Date.now();
    const baseBranch = `forge-adapter-live-base-${runId}`;
    const headBranch = `forge-adapter-live-head-${runId}`;
    const filePath = 'forge-adapter-live.txt';
    const fileText = 'one\ntwo\nthree\n';
    const branchPaths = [
        'projects',
        `${repo.owner}/${repo.name}`,
        'repository',
        'branches',
    ];

    async function deleteBranch(branch: string) {
        try {
            await forge.rest({
                method: HttpMethod.Delete,
                paths: [
                    ...branchPaths,
                    branch,
                ],
                responseShape: unknownShape(),
            });
        } catch {
            /** Already gone, such as a source branch removed by the merge. */
        }
    }

    const createdNumbers: number[] = [];

    it('creates, reads, comments on, merges, and cleans up its own merge request', async () => {
        try {
            const repoInfo = await forge.getRepo();

            await forge.rest({
                method: HttpMethod.Post,
                paths: branchPaths,
                search: {
                    branch: baseBranch,
                    ref: assertWrap.isDefined(repoInfo.defaultBranch),
                },
                responseShape: unknownShape(),
            });
            await forge.rest({
                method: HttpMethod.Post,
                paths: branchPaths,
                search: {
                    branch: headBranch,
                    ref: baseBranch,
                },
                responseShape: unknownShape(),
            });
            const commit = await forge.rest({
                method: HttpMethod.Post,
                paths: [
                    'projects',
                    `${repo.owner}/${repo.name}`,
                    'repository',
                    'commits',
                ],
                body: {
                    branch: headBranch,
                    commit_message: 'forge-adapter live test file',
                    actions: [
                        {
                            action: 'create',
                            file_path: filePath,
                            content: fileText,
                        },
                    ],
                },
                responseShape: defineShape({
                    id: '',
                }),
            });

            const created = await forge.createPullRequest({
                title: 'forge-adapter live test',
                body: 'Created by the forge-adapter tests and removed right after.',
                baseBranch,
                headBranch,
                isDraft: true,
            });
            const {number} = created;
            createdNumbers.push(number);

            const changedFiles = await waitUntil.isDefined(
                async () => {
                    const files = await forge.listChangedFiles({
                        pullRequestNumber: number,
                    });
                    return files.items.length ? files.items : undefined;
                },
                {
                    interval: {
                        seconds: 2,
                    },
                    timeout: {
                        seconds: 20,
                    },
                },
                'The merge request never listed changed files.',
            );
            assert.deepEquals(changedFiles, [
                {
                    path: filePath,
                    previousPath: undefined,
                    status: ChangedFileStatus.Added,
                    additions: 3,
                    deletions: 0,
                    hasLineDiff: true,
                },
            ]);

            const fileContents = await forge.getFileContents({
                ref: headBranch,
                path: filePath,
            });
            assert.strictEquals(fileContents?.text, fileText);
            assert.isUndefined(
                await forge.getFileContents({
                    ref: headBranch,
                    path: 'forge-adapter-missing.txt',
                }),
            );

            const html = await forge.renderMarkdown({
                text: '**bold**',
            });
            assert.isTrue(html.includes('>bold</strong>'));

            const review = await forge.createReview({
                pullRequestNumber: number,
                commitSha: commit.id,
                verdict: ReviewVerdict.Comment,
                comments: [
                    {
                        path: filePath,
                        body: 'Whole-file comment.',
                    },
                ],
            });
            assert.strictEquals(review.state, ReviewState.Commented);

            const threads = await forge.listReviewThreads({
                pullRequestNumber: number,
                maxCount: 5,
                include: {
                    [ItemInclude.AuthorRoles]: true,
                },
            });
            assert.deepEquals(
                threads.items.map((thread) => {
                    return {
                        path: thread.path,
                        isFileLevel: thread.isFileLevel,
                        roles: thread.comments.map((comment) => comment.authorRole),
                    };
                }),
                [
                    {
                        path: filePath,
                        isFileLevel: true,
                        roles: [
                            AuthorRole.Owner,
                        ],
                    },
                ],
            );

            /** No pipeline has run, so the merge is scheduled instead of happening now. */
            assert.deepEquals(
                await forge.mergePullRequest({
                    pullRequestNumber: number,
                    method: MergeMethod.Merge,
                    isBranchDeletedAfter: true,
                    isAutoMerge: true,
                }),
                {
                    isMerged: false,
                },
            );
        } finally {
            await Promise.all(
                createdNumbers.map(async (number) => {
                    try {
                        await forge.rest({
                            method: HttpMethod.Put,
                            paths: [
                                'projects',
                                `${repo.owner}/${repo.name}`,
                                'merge_requests',
                                String(number),
                            ],
                            body: {
                                state_event: 'close',
                            },
                            responseShape: unknownShape(),
                        });
                    } catch {
                        /** Already merged. */
                    }
                }),
            );
            await deleteBranch(headBranch);
            await deleteBranch(baseBranch);
        }
    });
});

/**
 * Searches the current user's own merge requests in the test repo, whose merge request 1 is
 * assigned to them and reviewed by them and whose others are unassigned drafts. Reads only, so it
 * stays well under gitlab.com's burst limit of about 100 requests.
 */
(testRepo ? describe : describe.skip)(`${GitlabForge.name} live search filters`, () => {
    const {pullRequestNumber, ...repo} = assertWrap.isDefined(testRepo);
    const forge = new GitlabForge({
        repo,
        auth: {
            type: AuthType.Cli,
        },
        fetch: createSpacedFetch(),
    });
    const testMergeRequest = `${repo.owner}/${repo.name}!${pullRequestNumber}`;
    const searchedRepo = {
        ...repo,
        host: forge.host,
    };
    const ownMergeRequests = {
        repos: [
            searchedRepo,
        ],
        isAuthored: true,
    };

    async function findNumbers(params: Readonly<SearchPullRequestsParams>) {
        /** Concurrent searches would each look up the current user. */
        await forge.getCurrentUser();
        return (await forge.searchPullRequests(params)).items.map((item) => {
            return `${item.baseRepo.owner}/${item.baseRepo.name}!${item.number}`;
        });
    }

    it('splits own merge requests by draft state and assignees', async () => {
        const [
            all,
            drafts,
            nonDrafts,
            assigned,
            unassigned,
            assignedWithoutAssignees,
            notAssigned,
            involvedWithoutAssignees,
        ] = await Promise.all([
            findNumbers(ownMergeRequests),
            findNumbers({
                ...ownMergeRequests,
                isDraft: true,
            }),
            findNumbers({
                ...ownMergeRequests,
                isDraft: false,
            }),
            findNumbers({
                ...ownMergeRequests,
                hasAssignees: true,
            }),
            findNumbers({
                ...ownMergeRequests,
                hasAssignees: false,
            }),
            findNumbers({
                ...ownMergeRequests,
                isAssigned: true,
                hasAssignees: false,
            }),
            findNumbers({
                ...ownMergeRequests,
                not: {
                    isAssigned: true,
                },
            }),
            findNumbers({
                isInvolved: true,
                hasAssignees: false,
            }),
        ]);

        assert.deepEquals(
            {
                draftsAndNonDrafts: [
                    ...drafts,
                    ...nonDrafts,
                ].toSorted(),
                assignedAndUnassigned: [
                    ...assigned,
                    ...unassigned,
                ].toSorted(),
                testMergeRequestIsNotDraft: nonDrafts.includes(testMergeRequest),
                testMergeRequestIsAssigned: assigned.includes(testMergeRequest),
                notAssigned: notAssigned.toSorted(),
                assignedWithoutAssignees,
                involvedWithoutAssignees: involvedWithoutAssignees.includes(testMergeRequest),
            },
            {
                draftsAndNonDrafts: all.toSorted(),
                assignedAndUnassigned: all.toSorted(),
                testMergeRequestIsNotDraft: true,
                testMergeRequestIsAssigned: true,
                notAssigned: all.filter((reference) => reference !== testMergeRequest).toSorted(),
                assignedWithoutAssignees: [],
                involvedWithoutAssignees: false,
            },
        );
    });
    it('matches reviewer states', async () => {
        const [
            all,
            requested,
            requestedDirectly,
            notRequested,
            reviewed,
        ] = await Promise.all([
            findNumbers(ownMergeRequests),
            findNumbers({
                ...ownMergeRequests,
                isReviewRequested: true,
            }),
            findNumbers({
                ...ownMergeRequests,
                isRequestedDirectly: true,
            }),
            findNumbers({
                ...ownMergeRequests,
                not: {
                    isReviewRequested: true,
                },
            }),
            findNumbers({
                ...ownMergeRequests,
                isReviewedByViewer: true,
            }),
        ]);

        assert.deepEquals(
            {
                requestedDirectly: requestedDirectly.toSorted(),
                requestedAndNotRequested: [
                    ...requested,
                    ...notRequested,
                ].toSorted(),
                testMergeRequestIsReviewed: reviewed.includes(testMergeRequest),
            },
            {
                requestedDirectly: requested.toSorted(),
                requestedAndNotRequested: all.toSorted(),
                testMergeRequestIsReviewed: true,
            },
        );
    });
    it('matches repos, excluded repos, and archived repos', async () => {
        const [
            all,
            withMissingRepo,
            excluded,
            otherHost,
            archivedExcluded,
            archivedExcludedInRepos,
        ] = await Promise.all([
            findNumbers(ownMergeRequests),
            findNumbers({
                ...ownMergeRequests,
                repos: [
                    searchedRepo,
                    {
                        ...searchedRepo,
                        name: 'forge-adapter-missing-repo',
                    },
                ],
            }),
            findNumbers({
                isAuthored: true,
                excludedRepos: [
                    searchedRepo,
                ],
            }),
            findNumbers({
                repos: [
                    {
                        ...searchedRepo,
                        host: 'other-host.example.com',
                    },
                ],
            }),
            findNumbers({
                ...ownMergeRequests,
                repos: undefined,
                isArchivedExcluded: true,
            }),
            findNumbers({
                ...ownMergeRequests,
                isArchivedExcluded: true,
            }),
        ]);

        assert.deepEquals(
            {
                withMissingRepo: withMissingRepo.toSorted(),
                excluded: excluded.includes(testMergeRequest),
                otherHost,
                archivedExcluded: archivedExcluded.toSorted(),
                archivedExcludedInRepos: archivedExcludedInRepos.toSorted(),
            },
            {
                withMissingRepo: all.toSorted(),
                excluded: false,
                otherHost: [],
                archivedExcluded: all.toSorted(),
                archivedExcludedInRepos: all.toSorted(),
            },
        );
    });
    it('leaves out merge requests authored by the current user', async () => {
        const viewer = await forge.getCurrentUser();
        const {items} = await forge.searchPullRequests({
            not: {
                isAuthored: true,
            },
            state: PullRequestState.Open,
            maxCount: 3,
        });

        assert.deepEquals(
            items.filter((item) => item.author?.username === viewer.username),
            [],
        );
    });
});

/**
 * Reads only existing pipelines, since creating one needs CI config and runner minutes. The test
 * project may have none, so the job reads only run when it does.
 */
(testRepo ? describe : describe.skip)(`${GitlabForge.name} live CI reads`, () => {
    const {pullRequestNumber: _pullRequestNumber, ...repo} = assertWrap.isDefined(testRepo);
    const forge = new GitlabForge({
        repo,
        auth: {
            type: AuthType.Cli,
        },
        fetch: createSpacedFetch(),
    });

    it('lists pipelines and their jobs', async () => {
        const {items, isTruncated} = await forge.listCiRuns({
            maxCount: 2,
        });
        const unmatched = await forge.listCiRuns({
            workflow: 'forge-adapter-no-such-pipeline-name',
            branch: 'forge-adapter-no-such-branch',
        });

        assert.isTrue(items.length <= 2);
        assert.isBoolean(isTruncated);
        assert.deepEquals(unmatched.items, []);

        const run = items[0];
        if (run) {
            const jobs = await forge.listCiJobs({
                ciRunId: run.id,
            });
            assert.deepEquals(
                jobs.map((job) => job.ciRunId),
                jobs.map(() => run.id),
            );
        }
    });
});
