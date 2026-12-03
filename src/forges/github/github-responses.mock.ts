// cspell:words prrc prrt unresolve

import {
    omitObjectKeys,
    type PartialWithUndefined,
    type UnionToIntersection,
} from '@augment-vir/common';
import {type RuntimeTypeOf} from 'object-shape-tester';
import {
    GithubRunConclusion,
    GithubRunStatus,
    type githubWorkflowJobShape,
    type githubWorkflowRunShape,
} from './github-ci.js';
import {
    GithubReactionContent,
    type githubPullRequestCommentShape,
    type githubPullRequestDetailsShape,
    type GithubReviewThread,
    type githubThreadCommentShape,
} from './github-pull-request-details.js';
import {
    GithubMergeStateStatus,
    type GithubIncludeFragment,
    type githubIncludeFragments,
} from './github-pull-request-include.js';
import {
    GithubAuthorAssociation,
    GithubPullRequestState,
    type githubActorShape,
    type githubPullRequestShape,
} from './github-pull-request.js';
import {type githubReleaseShape} from './github-release.js';
import {
    GithubReviewState,
    GithubReviewSubjectType,
    type githubIssueCommentShape,
    type githubReviewCommentShape,
    type githubReviewShape,
} from './github-review.js';
import {
    GithubCheckConclusion,
    GithubCheckStatus,
    GithubStatusState,
    type GithubCheckContext,
} from './github-search.js';

/**
 * Builds a GitHub GraphQL `Actor` for a user, copied in structure from a real response with fake
 * values.
 *
 * @category Internal
 */
export function createGithubActor(login = 'example-user'): typeof githubActorShape.runtimeType {
    return {
        __typename: 'User',
        login,
        avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
        url: `https://github.com/${login}`,
        name: 'Example User',
    };
}

const githubUser = createGithubActor();

/**
 * Builds a GitHub GraphQL `PullRequest` node, copied in structure from a real response with fake
 * values.
 *
 * @category Internal
 */
export function createGithubPullRequestNode(
    overrides: Partial<typeof githubPullRequestShape.runtimeType> = {},
): typeof githubPullRequestShape.runtimeType {
    return {
        id: 'PR_pullRequest5',
        number: 5,
        url: 'https://github.com/example-owner/example-repo/pull/5',
        title: 'Add a feature',
        body: '<!-- hidden -->\nSome description.',
        author: githubUser,
        authorAssociation: GithubAuthorAssociation.Member,
        state: GithubPullRequestState.Open,
        baseRefName: 'main',
        baseRefOid: '5b2c1e0f6a7d8c9b0a1f2e3d4c5b6a7980716253',
        headRefName: 'feature',
        headRefOid: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
        isDraft: false,
        isCrossRepository: false,
        createdAt: '2026-10-28T22:13:29Z',
        updatedAt: '2026-10-29T08:01:02Z',
        closedAt: null,
        mergedAt: null,
        mergedBy: null,
        repository: {
            owner: {
                login: 'example-owner',
            },
            name: 'example-repo',
        },
        headRepository: {
            owner: {
                login: 'example-owner',
            },
            name: 'example-repo',
        },
        assignees: {
            nodes: [],
        },
        labels: createGithubConnectionPage([
            {
                name: 'bug',
                color: 'd73a4a',
            },
        ]),
        ...overrides,
    };
}

/**
 * Builds a GitHub GraphQL `PullRequestReview` node, copied in structure from a real response with
 * fake values.
 *
 * @category Internal
 */
export function createGithubReviewNode(
    overrides: Partial<typeof githubReviewShape.runtimeType> = {},
): typeof githubReviewShape.runtimeType {
    return {
        id: 'PRR_review1',
        author: githubUser,
        authorAssociation: GithubAuthorAssociation.Member,
        state: GithubReviewState.Approved,
        commit: {
            oid: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
        },
        body: 'Looks good.',
        url: 'https://github.com/example-owner/example-repo/pull/5#pullrequestreview-1',
        submittedAt: '2026-10-29T15:43:37Z',
        ...overrides,
    };
}

/**
 * Builds a GitHub GraphQL `PullRequestReviewComment` node, copied in structure from a real response
 * with fake values.
 *
 * @category Internal
 */
export function createGithubReviewCommentNode(
    overrides: Partial<typeof githubReviewCommentShape.runtimeType> = {},
): typeof githubReviewCommentShape.runtimeType {
    return {
        id: 'PRRC_comment1',
        path: 'src/index.ts',
        authorAssociation: GithubAuthorAssociation.Member,
        subjectType: GithubReviewSubjectType.Line,
        line: 12,
        originalLine: 12,
        outdated: false,
        body: 'Rename this.',
        url: 'https://github.com/example-owner/example-repo/pull/5#discussion_r1',
        ...overrides,
    };
}

/**
 * Builds a GitHub GraphQL `IssueComment` node, copied in structure from a real response with fake
 * values.
 *
 * @category Internal
 */
export function createGithubIssueCommentNode(
    overrides: Partial<typeof githubIssueCommentShape.runtimeType> = {},
): typeof githubIssueCommentShape.runtimeType {
    return {
        id: 'IC_comment1',
        author: githubUser,
        authorAssociation: GithubAuthorAssociation.Member,
        body: 'Thanks!',
        url: 'https://github.com/example-owner/example-repo/pull/5#issuecomment-1',
        createdAt: '2026-10-22T11:27:23Z',
        ...overrides,
    };
}

/**
 * Builds a GitHub GraphQL connection page.
 *
 * @category Internal
 */
export function createGithubConnectionPage<Node>(
    nodes: ReadonlyArray<Node>,
    endCursor?: string | undefined,
) {
    return {
        pageInfo: {
            hasNextPage: !!endCursor,
            endCursor: endCursor || null,
        },
        nodes: [
            ...nodes,
        ],
    };
}

/**
 * Builds a page of a GitHub GraphQL `search` connection. `issueCount` defaults to the number of
 * `nodes`.
 *
 * @category Internal
 */
export function createGithubSearchPage<Node>(
    nodes: ReadonlyArray<Node>,
    {
        endCursor,
        issueCount = nodes.length,
    }: Readonly<
        PartialWithUndefined<{
            endCursor: string;
            issueCount: number;
        }>
    > = {},
) {
    return {
        issueCount,
        ...createGithubConnectionPage(nodes, endCursor),
    };
}

/**
 * Every {@link GithubIncludeFragment}'s fields on one pull request node.
 *
 * @category Internal
 */
export type GithubIncludeNode = {
    id: string;
} & UnionToIntersection<
    {
        [Fragment in GithubIncludeFragment]: RuntimeTypeOf<
            (typeof githubIncludeFragments)[Fragment]['shape']
        >;
    }[GithubIncludeFragment]
>;

/**
 * Builds a GitHub GraphQL `PullRequest` node with every include fragment selected, copied in
 * structure from a real response with fake values. By default its base branch requires nothing,
 * nobody reviewed or was requested, its head commit has no checks, and it can merge.
 *
 * @category Internal
 */
export function createGithubIncludeNode(
    overrides: Partial<GithubIncludeNode> = {},
): GithubIncludeNode {
    return {
        id: 'PR_pullRequest5',
        checkCounts: {
            nodes: [
                {
                    commit: {
                        statusCheckRollup: null,
                    },
                },
            ],
        },
        reviewDecision: null,
        baseRef: {
            refUpdateRule: null,
            rules: {
                nodes: [],
            },
        },
        viewerLatestReviewRequest: null,
        reviewRequests: createGithubConnectionPage([]),
        reviews: createGithubConnectionPage([]),
        reviewRequestedEvents: {
            nodes: [],
        },
        reviewThreads: createGithubConnectionPage([]),
        additions: 10,
        deletions: 2,
        changedFiles: 3,
        commitCount: {
            totalCount: 1,
        },
        mergeStateStatus: GithubMergeStateStatus.Clean,
        readyForReviewEvents: {
            nodes: [],
        },
        ...overrides,
    };
}

/**
 * Builds a GitHub GraphQL `CheckRun` node, copied in structure from a real response with fake
 * values.
 *
 * @category Internal
 */
export function createGithubCheckRunNode(
    overrides: Partial<Extract<GithubCheckContext, {__typename: 'CheckRun'}>> = {},
): GithubCheckContext {
    return {
        __typename: 'CheckRun',
        name: 'test',
        title: null,
        status: GithubCheckStatus.Completed,
        conclusion: GithubCheckConclusion.Success,
        startedAt: '2026-10-29T10:00:00Z',
        detailsUrl: 'https://github.com/example-owner/example-repo/actions/runs/1/job/1',
        isRequired: false,
        checkSuite: {
            workflowRun: {
                databaseId: 40_902_013_598,
                event: 'pull_request',
                workflow: {
                    name: 'Tests',
                },
            },
        },
        ...overrides,
    };
}

/**
 * Builds a GitHub GraphQL `StatusContext` node, copied in structure from a real response with fake
 * values.
 *
 * @category Internal
 */
export function createGithubStatusContextNode(
    overrides: Partial<Extract<GithubCheckContext, {__typename: 'StatusContext'}>> = {},
): GithubCheckContext {
    return {
        __typename: 'StatusContext',
        context: 'ci/external',
        description: null,
        state: GithubStatusState.Success,
        targetUrl: 'https://ci.example.com/build/1',
        createdAt: '2026-10-29T10:00:00Z',
        isRequired: false,
        ...overrides,
    };
}

/**
 * Builds a GitHub GraphQL `IssueComment` node with reactions, copied in structure from a real
 * response with fake values. GitHub lists every reaction kind, including ones nobody left.
 *
 * @category Internal
 */
export function createGithubPullRequestCommentNode(
    overrides: Partial<RuntimeTypeOf<typeof githubPullRequestCommentShape>> = {},
): RuntimeTypeOf<typeof githubPullRequestCommentShape> {
    return {
        id: 'IC_comment1',
        author: githubUser,
        authorAssociation: GithubAuthorAssociation.Member,
        body: 'Thanks!',
        url: 'https://github.com/example-owner/example-repo/pull/5#issuecomment-1',
        createdAt: '2026-10-22T11:27:23Z',
        reactionGroups: [
            {
                content: GithubReactionContent.ThumbsUp,
                viewerHasReacted: true,
                reactors: {
                    totalCount: 2,
                },
            },
            {
                content: GithubReactionContent.Eyes,
                viewerHasReacted: false,
                reactors: {
                    totalCount: 0,
                },
            },
        ],
        ...overrides,
    };
}

/**
 * Builds a GitHub GraphQL `PullRequestReviewComment` node inside a thread, copied in structure from
 * a real response with fake values.
 *
 * @category Internal
 */
export function createGithubThreadCommentNode(
    overrides: Partial<RuntimeTypeOf<typeof githubThreadCommentShape>> = {},
): RuntimeTypeOf<typeof githubThreadCommentShape> {
    return {
        ...createGithubPullRequestCommentNode({
            id: 'PRRC_comment1',
            body: 'Rename this.',
            url: 'https://github.com/example-owner/example-repo/pull/5#discussion_r1',
            reactionGroups: [],
        }),
        diffHunk: '@@ -0,0 +1,3 @@\n+line one\n+line two',
        ...overrides,
    };
}

/**
 * Builds a GitHub GraphQL `PullRequestReviewThread` node, copied in structure from a real response
 * with fake values.
 *
 * @category Internal
 */
export function createGithubReviewThreadNode(
    overrides: Partial<GithubReviewThread> = {},
): GithubReviewThread {
    return {
        id: 'PRRT_thread1',
        path: 'src/index.ts',
        line: 2,
        subjectType: GithubReviewSubjectType.Line,
        isResolved: false,
        isOutdated: false,
        viewerCanResolve: true,
        viewerCanUnresolve: false,
        comments: createGithubConnectionPage([
            createGithubThreadCommentNode(),
        ]),
        ...overrides,
    };
}

/**
 * A GitHub GraphQL `PullRequest` node selected with `githubPullRequestDetailsFields`.
 *
 * @category Internal
 */
export type GithubPullRequestDetailsNode = RuntimeTypeOf<typeof githubPullRequestDetailsShape> &
    Omit<GithubIncludeNode, 'checkCounts' | 'reviewThreads'>;

/**
 * Builds a GitHub GraphQL `PullRequest` node selected with `githubPullRequestDetailsFields`, copied
 * in structure from a real response with fake values. Every connection fits in its first page.
 *
 * @category Internal
 */
export function createGithubPullRequestDetailsNode(
    overrides: Partial<GithubPullRequestDetailsNode> = {},
): GithubPullRequestDetailsNode {
    return {
        ...createGithubPullRequestNode(),
        ...omitObjectKeys(
            createGithubIncludeNode({
                reviewRequests: createGithubConnectionPage([
                    {
                        requestedReviewer: githubUser,
                    },
                ]),
                reviews: createGithubConnectionPage([
                    createGithubReviewNode(),
                ]),
            }),
            [
                'checkCounts',
            ],
        ),
        commits: {
            nodes: [
                {
                    commit: {
                        statusCheckRollup: {
                            contexts: createGithubConnectionPage([
                                createGithubCheckRunNode(),
                            ]),
                        },
                    },
                },
            ],
        },
        reviewThreads: createGithubConnectionPage([
            createGithubReviewThreadNode(),
        ]),
        comments: createGithubConnectionPage([
            createGithubPullRequestCommentNode(),
        ]),
        ...overrides,
    };
}

/**
 * Builds a GitHub REST release, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGithubRelease(
    overrides: Partial<RuntimeTypeOf<typeof githubReleaseShape>> = {},
): RuntimeTypeOf<typeof githubReleaseShape> {
    return {
        id: 428_047_883,
        tag_name: 'v1.2.0',
        name: 'v1.2.0',
        body: 'Previous: v1.1.0',
        draft: false,
        prerelease: false,
        html_url: 'https://github.com/example-owner/example-repo/releases/tag/v1.2.0',
        created_at: '2026-10-29T15:28:56Z',
        published_at: '2026-10-29T15:29:24Z',
        ...overrides,
    };
}

/**
 * Builds a GitHub REST workflow run, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGithubWorkflowRun(
    overrides: Partial<RuntimeTypeOf<typeof githubWorkflowRunShape>> = {},
): RuntimeTypeOf<typeof githubWorkflowRunShape> {
    return {
        id: 40_902_013_598,
        path: '.github/workflows/tests.yml@refs/heads/dev',
        name: 'tests',
        head_branch: 'dev',
        head_sha: 'b063d4f909bbe571fd155bbae91580975504e937',
        status: GithubRunStatus.Completed,
        conclusion: GithubRunConclusion.Failure,
        html_url: 'https://github.com/example-owner/example-repo/actions/runs/40902013598',
        created_at: '2026-10-29T15:29:01Z',
        run_started_at: '2026-10-29T15:29:05Z',
        ...overrides,
    };
}

/**
 * Builds a GitHub REST workflow job, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGithubWorkflowJob(
    overrides: Partial<RuntimeTypeOf<typeof githubWorkflowJobShape>> = {},
): RuntimeTypeOf<typeof githubWorkflowJobShape> {
    return {
        id: 40_902_013_700,
        run_id: 40_902_013_598,
        name: 'test',
        status: GithubRunStatus.Completed,
        conclusion: GithubRunConclusion.Success,
        html_url:
            'https://github.com/example-owner/example-repo/actions/runs/40902013598/job/40902013700',
        started_at: '2026-10-29T15:29:10Z',
        completed_at: '2026-10-29T15:30:10Z',
        ...overrides,
    };
}
