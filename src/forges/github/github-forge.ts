// cspell:words commitish reactable unresolve unresolving
import {assertWrap, check} from '@augment-vir/assert';
import {
    arrayToObject,
    awaitedBlockingMap,
    chunkArray,
    HttpMethod,
    HttpStatus,
    omitObjectKeys,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {createUtcFullDate} from 'date-vir';
import {
    assertWrapValidShape,
    checkValidShape,
    checkWrapValidShape,
    defineShape,
    nullableShape,
    optionalShape,
    unknownShape,
    type RuntimeTypeOf,
    type Shape,
} from 'object-shape-tester';
import {buildUrl, UrlEncoding} from 'url-vir';
import {type AuthorRoleFields} from '../../data/author-role.js';
import {type Check} from '../../data/check-summary.js';
import {type CiJob} from '../../data/ci.js';
import {ForgeCapability} from '../../data/forge-capability.js';
import {defaultForgeHosts, ForgeType} from '../../data/forge-type.js';
import {ItemInclude} from '../../data/item-include.js';
import {MergeMethod} from '../../data/merge-method.js';
import {type PullRequestDetailsWithAnyIncludes} from '../../data/pull-request-details.js';
import {
    PullRequestInclude,
    type FullPullRequest,
    type PullRequestIncludeSelection,
} from '../../data/pull-request-include.js';
import {PullRequestSort, type PullRequest} from '../../data/pull-request.js';
import {type RateLimit} from '../../data/rate-limit.js';
import {type ReleaseAsset} from '../../data/release-asset.js';
import {type Repo} from '../../data/repo.js';
import {type NewReviewComment} from '../../data/review.js';
import {ForgeHttpError} from '../../errors/forge-http.error.js';
import {
    GithubGraphqlError,
    githubGraphqlErrorEntryShape,
    type GithubGraphqlErrorEntry,
} from '../../errors/github-graphql.error.js';
import {RateLimitedError} from '../../errors/rate-limited.error.js';
import {
    type AddAssigneesParams,
    type AddPendingReviewCommentsParams,
    type CiRunIdParams,
    type CreateIssueCommentParams,
    type CreatePullRequestParams,
    type CreateReleaseParams,
    type CreateReviewParams,
    type FindPullRequestForCommitParams,
    type GetFileContentsParams,
    type GetJobLogParams,
    type GetPullRequestDetailsParams,
    type GetReleaseByTagParams,
    type GetReviewParams,
    type GitForge,
    type GitForgeParams,
    type ListAuthoredItemsParams,
    type ListCiRunsParams,
    type ListPullRequestItemsParams,
    type ListPullRequestsParams,
    type ListReviewCommentsParams,
    type ListReviewThreadsParams,
    type MarkFilesViewedParams,
    type MergePullRequestParams,
    type RenderMarkdownParams,
    type ReplyToThreadParams,
    type RequestReviewersParams,
    type SearchPullRequestsParams,
    type SetReactionParams,
    type SetThreadResolvedParams,
    type SubmitPendingReviewParams,
    type UpdatePullRequestParams,
    type UpdateReleaseParams,
    type UploadReleaseAssetParams,
} from '../../forge/git-forge.js';
import {pickPullRequestForCommit} from '../../forge/pick-pull-request-for-commit.js';
import {RestGitForge} from '../../forge/rest-git-forge.js';
import {collectPages, truncateItems, type CollectPage} from '../../http/collect-pages.js';
import {
    createMergeBlockedError,
    isNotFound,
    undefinedIfNotFound,
} from '../../http/forge-error-helpers.js';
import {extractRateLimitReset, forgeRequest} from '../../http/forge-request.js';
import {createGraphqlResponseShape} from '../../http/graphql-response.js';
import {mapConcurrently} from '../../http/map-concurrently.js';
import {repoPaths} from '../../http/repo-paths.js';
import {isSameRepo} from '../../repo/is-same-repo.js';
import {githubChangedFileShape, mapGithubChangedFile} from './github-changed-file.js';
import {
    githubWorkflowJobShape,
    githubWorkflowRunShape,
    mapGithubWorkflowJob,
    mapGithubWorkflowRun,
} from './github-ci.js';
import {
    githubDetailsIncludeFragments,
    githubPullRequestCommentFields,
    githubPullRequestCommentShape,
    githubPullRequestDetailsFields,
    githubPullRequestDetailsShape,
    githubReactionContents,
    githubReactionUsersFields,
    githubReactionUsersShape,
    githubReviewThreadFields,
    githubReviewThreadShape,
    githubThreadCommentFields,
    githubThreadCommentShape,
    mapGithubPullRequestComment,
    mapGithubReactionUsers,
    mapGithubReviewThread,
    withReactionUsers,
    withReactionUsersInThread,
    type GithubReviewThread,
} from './github-pull-request-details.js';
import {
    buildAllGithubIncludeFields,
    buildGithubIncludeFields,
    createGithubChecksCacheKey,
    createGithubIncludeFields,
    findUnclearGithubViewerReviewIds,
    GithubIncludeFragment,
    githubRequestedReviewerFields,
    githubRequestedReviewerShape,
    isListingGithubChecks,
    readGithubIncludeBatchSize,
    readGithubIncludeData,
    readSelectedIncludes,
    selectGithubIncludeFragments,
    type GithubIncludeData,
} from './github-pull-request-include.js';
import {
    githubActorFields,
    githubActorShape,
    githubConnectionPageFields,
    githubLabelShape,
    githubPageInfoShape,
    githubPullRequestFields,
    githubPullRequestShape,
    githubPullRequestStates,
    mapGithubActor,
    mapGithubAuthorRole,
    mapGithubLabel,
    mapGithubPullRequest,
} from './github-pull-request.js';
import {githubReleaseShape, mapGithubRelease} from './github-release.js';
import {
    GithubDiffSide,
    githubIssueCommentFields,
    githubIssueCommentShape,
    githubReviewCommentFields,
    githubReviewCommentShape,
    githubReviewEvents,
    githubReviewFields,
    githubReviewShape,
    GithubReviewSubjectType,
    mapGithubIssueComment,
    mapGithubReview,
    mapGithubReviewComment,
} from './github-review.js';
import {
    createGithubSearchQuery,
    dedupeGithubChecks,
    githubCheckContextsPageQuery,
    githubCheckContextsPageShape,
    githubRateLimitFields,
    githubRateLimitShape,
    searchSortQualifiers,
    searchStateQualifiers,
} from './github-search.js';

const githubReleaseAssetShape = defineShape({
    id: 0,
    name: '',
    size: 0,
    browser_download_url: '',
});

/**
 * Params for {@link GithubForge.graphql}.
 *
 * @category Internal
 */
export type GithubGraphqlParams<ResponseShape extends Shape> = {
    query: string;
    /** Validates the response's `data`. Extra keys are allowed. */
    responseShape: ResponseShape;
} & PartialWithUndefined<{
    variables: Readonly<Record<string, unknown>>;
    /**
     * Retry network failures and 5xx responses. Only set this for queries, never mutations: GitHub
     * can report a failure for a mutation that it actually applied.
     *
     * @default false
     */
    isRetryable: boolean;
    /**
     * Return `data` despite the response's errors when this returns `true` for every one of them
     * and `data` still matches `responseShape`. By default, any error throws.
     */
    isIgnoredError: (
        error: Readonly<GithubGraphqlErrorEntry>,
        data: Readonly<RuntimeTypeOf<ResponseShape>>,
    ) => boolean;
}>;

const graphqlResponseShape = createGraphqlResponseShape(githubGraphqlErrorEntryShape);

const pullRequestPageShape = defineShape({
    pageInfo: githubPageInfoShape,
    nodes: [
        githubPullRequestShape,
    ],
});

const githubOrders: Readonly<Record<PullRequestSort, {field: string; direction: string}>> = {
    [PullRequestSort.CreatedAscending]: {
        field: 'CREATED_AT',
        direction: 'ASC',
    },
    [PullRequestSort.CreatedDescending]: {
        field: 'CREATED_AT',
        direction: 'DESC',
    },
    [PullRequestSort.UpdatedAscending]: {
        field: 'UPDATED_AT',
        direction: 'ASC',
    },
    [PullRequestSort.UpdatedDescending]: {
        field: 'UPDATED_AT',
        direction: 'DESC',
    },
};

const markFilesViewedBatchSize = 20;

/** GitHub sends `RATE_LIMIT` when the hourly budget is already spent. */
const githubRateLimitErrorTypes: ReadonlyArray<string> = [
    'RATE_LIMITED',
    'RATE_LIMIT',
];

/** GitHub's statuses for a merge it refuses. */
const mergeBlockedReasons: Readonly<Partial<Record<number, string>>> = {
    [HttpStatus.MethodNotAllowed]: 'the forge refused to merge it, such as for branch protection',
    [HttpStatus.Conflict]: 'its head moved past `expectedHeadSha`',
};

/** GitHub stops listing a pull request's files here. */
const maxChangedFiles = 3000;

const githubFileContentsShape = defineShape({
    type: '',
    sha: '',
    encoding: optionalShape('', {
        alsoUndefined: true,
    }),
    content: optionalShape('', {
        alsoUndefined: true,
    }),
});

/** `atob` skips the line breaks that GitHub puts in its base64. */
function decodeBase64(base64: string) {
    return Uint8Array.from(atob(base64), (character) => {
        return assertWrap.isDefined(character.codePointAt(0));
    });
}

/** `FastForward` never reaches this forge: its capability is `false`. */
const githubMergeMethods: Readonly<Record<MergeMethod, string | undefined>> = {
    [MergeMethod.Merge]: 'merge',
    [MergeMethod.Squash]: 'squash',
    [MergeMethod.Rebase]: 'rebase',
    [MergeMethod.FastForward]: undefined,
};

/**
 * Each searched pull request selects several nested lists, and GitHub charges for every node they
 * could return, so search pages are smaller than {@link maxPageSize}.
 */
const searchPageSize = 50;

/** GitHub's largest allowed page size. */
const maxPageSize = 100;

/**
 * The workflow runs endpoint returns no more than this many runs for a query that filters by
 * branch.
 */
const maxFilteredCiRuns = 1000;

/** The most entries {@link GithubForge.checksCache} keeps. */
const maxCachedChecks = 500;

/** Search errors for a single result the token can't read. */
const skippableSearchErrorTypes: ReadonlyArray<string> = [
    'FORBIDDEN',
    'NOT_FOUND',
];

type ConnectionVariables = {
    first: number;
    after: string | undefined;
};

function readNextCursor(pageInfo: Readonly<typeof githubPageInfoShape.runtimeType>) {
    return (pageInfo.hasNextPage && pageInfo.endCursor) || undefined;
}

/**
 * A connection field of a pull request, with the node fields to select and the node's shape.
 *
 * @category Internal
 */
export type GithubConnectionSelection<NodeShape extends Shape> = {
    name: string;
    nodeFields: string;
    nodeShape: NodeShape;
};

/** The write methods' results don't carry the author's role. */
function omitAuthorRole<const Value extends {authorRole: unknown}>(value: Readonly<Value>) {
    return omitObjectKeys(value, [
        'authorRole',
    ]);
}

/** Pages through a GraphQL connection with `first` and `after`. */
async function collectConnection<Node>({
    maxCount,
    fetchConnection,
    isWanted,
}: Readonly<
    {
        maxCount: number;
        fetchConnection: (variables: ConnectionVariables) => Promise<{
            pageInfo: typeof githubPageInfoShape.runtimeType;
            nodes: Node[];
        }>;
    } & PartialWithUndefined<{
        /** Nodes it rejects don't count toward `maxCount`. */
        isWanted: (node: Node) => boolean;
    }>
>) {
    return await collectPages({
        maxCount,
        async fetchPage(cursor: string | undefined, {neededCount}) {
            const connection = await fetchConnection({
                /** A filtered connection can't know how many it needs, so it takes full pages. */
                first: isWanted ? maxPageSize : Math.min(maxPageSize, neededCount),
                after: cursor,
            });
            return {
                items: isWanted ? connection.nodes.filter(isWanted) : connection.nodes,
                nextCursor: readNextCursor(connection.pageInfo),
            };
        },
    });
}

/**
 * GitHub's branch filters also match fork branches with the same name, and search's `head:` and
 * `base:` also match branches that start with the given name.
 */
function matchesBranchFilters(
    pullRequest: Readonly<PullRequest>,
    {headBranch, baseBranch}: Readonly<Pick<ListPullRequestsParams, 'headBranch' | 'baseBranch'>>,
) {
    return (
        (!headBranch ||
            (pullRequest.headBranch === headBranch && !pullRequest.isCrossRepository)) &&
        (!baseBranch || pullRequest.baseBranch === baseBranch)
    );
}

/**
 * Pages through a GraphQL `search` connection, returning each whole response so callers can read
 * more than the nodes from it.
 */
async function collectSearchPages<
    const Page extends Readonly<{
        search: Readonly<{
            issueCount: number;
            pageInfo: typeof githubPageInfoShape.runtimeType;
            nodes: ReadonlyArray<unknown>;
        }>;
    }>,
>({
    maxCount,
    pageSize,
    fetchSearchPage,
}: Readonly<{
    maxCount: number;
    pageSize: number;
    fetchSearchPage: (variables: ConnectionVariables) => Promise<Page>;
}>) {
    const {items: pages} = await collectPages({
        async fetchPage(cursor: Readonly<{after: string; nodeCount: number}> | undefined) {
            const previousNodeCount = cursor?.nodeCount ?? 0;
            const page = await fetchSearchPage({
                first: Math.min(pageSize, maxCount - previousNodeCount),
                after: cursor?.after,
            });
            const nodeCount = previousNodeCount + page.search.nodes.length;
            const after = readNextCursor(page.search.pageInfo);

            return {
                items: [
                    page,
                ],
                nextCursor:
                    after && nodeCount < maxCount
                        ? {
                              after,
                              nodeCount,
                          }
                        : undefined,
            };
        },
    });
    /** `collectPages` always fetches the first page, so there's at least one. */
    const lastSearch = assertWrap.isDefined(pages.at(-1)).search;
    const nodeCount = pages.reduce((total, page) => total + page.search.nodes.length, 0);

    return {
        pages,
        /**
         * GitHub stops returning search results past its search result limit and reports
         * `hasNextPage: false` there, so `issueCount` is the only sign of the rest.
         */
        isTruncated: lastSearch.pageInfo.hasNextPage || nodeCount < lastSearch.issueCount,
    };
}

/**
 * GitHub returns `null` for a search result the token can't read, such as a pull request in an org
 * that enforces SAML, with a `FORBIDDEN` or `NOT_FOUND` error for just that node.
 */
function isSkippedSearchNodeError(
    error: Readonly<GithubGraphqlErrorEntry>,
    data: Readonly<{search: Readonly<{nodes: ReadonlyArray<unknown>}>}>,
) {
    const [
        field,
        connectionField,
        index,
    ] = error.path || [];

    return (
        !!error.type &&
        skippableSearchErrorTypes.includes(error.type) &&
        field === 'search' &&
        connectionField === 'nodes' &&
        check.isNumber(index) &&
        data.search.nodes[index] === null
    );
}

/** `true` when every error says that `fieldName` doesn't exist. */
function isGraphqlNotFoundError(error: unknown, fieldName: string) {
    return (
        error instanceof GithubGraphqlError &&
        error.errors.every((entry) => {
            return entry.type === 'NOT_FOUND' && entry.path?.at(-1) === fieldName;
        })
    );
}

async function undefinedIfGraphqlNotFound<Result>(
    fetchResult: () => Promise<Result>,
    fieldName: string,
) {
    try {
        return await fetchResult();
    } catch (error) {
        if (isGraphqlNotFoundError(error, fieldName)) {
            return undefined;
        }
        throw error;
    }
}

function createReviewThreadInput(comment: Readonly<NewReviewComment>) {
    return {
        path: comment.path,
        body: comment.body,
        ...(comment.line == undefined
            ? {
                  subjectType: GithubReviewSubjectType.File,
              }
            : {
                  line: comment.line,
                  side: GithubDiffSide.Right,
              }),
    };
}

/** @category Internal */
export type GithubPullRequestNode = typeof githubPullRequestShape.runtimeType;

/** Include requests that run at once. */
const maxConcurrentIncludeRequests = 5;

/** Comments per reaction users query, so a query's node count stays well under GitHub's limit. */
const reactionUsersBatchSize = 20;

const reviewRequestNodeFields = `requestedReviewer { ${githubRequestedReviewerFields} }`;

const reviewRequestNodeShape = defineShape({
    requestedReviewer: githubRequestedReviewerShape,
});

const reviewThreadStateShape = defineShape({
    isResolved: false,
});

/** `data` with its first pages of connections replaced by every node in them. */
function completeGithubIncludeData({
    data,
    reviewRequests,
    reviews,
    threads,
}: Readonly<{
    data: Readonly<GithubIncludeData>;
    reviewRequests: ReadonlyArray<Readonly<typeof reviewRequestNodeShape.runtimeType>> | undefined;
    reviews: ReadonlyArray<Readonly<typeof githubReviewShape.runtimeType>> | undefined;
    threads: ReadonlyArray<Readonly<typeof reviewThreadStateShape.runtimeType>> | undefined;
}>): GithubIncludeData {
    const reviewRequestsData = data[GithubIncludeFragment.ReviewRequests];
    const reviewsData = data[GithubIncludeFragment.Reviews];
    const threadsData = data[GithubIncludeFragment.Threads];

    return {
        ...data,
        [GithubIncludeFragment.ReviewRequests]:
            reviewRequestsData && reviewRequests
                ? {
                      reviewRequests: {
                          ...reviewRequestsData.reviewRequests,
                          nodes: [...reviewRequests],
                      },
                  }
                : reviewRequestsData,
        [GithubIncludeFragment.Reviews]:
            reviewsData && reviews
                ? {
                      reviews: {
                          ...reviewsData.reviews,
                          nodes: [...reviews],
                      },
                  }
                : reviewsData,
        [GithubIncludeFragment.Threads]:
            threadsData && threads
                ? {
                      reviewThreads: {
                          ...threadsData.reviewThreads,
                          nodes: [...threads],
                      },
                  }
                : threadsData,
    };
}

/**
 * {@link GitForge} for github.com and GitHub Enterprise Server.
 *
 * @category Main
 */
export class GithubForge extends RestGitForge {
    public readonly forgeType = ForgeType.Github;

    /**
     * Github.com serves its APIs from api.github.com, and GitHub Enterprise Server from its own
     * host.
     */
    protected override readonly apiOrigin: string;
    /** GitHub Enterprise Server serves its APIs under `/api` on the same host. */
    protected readonly graphqlPaths: string[];
    /** GitHub Enterprise Server serves its REST API under `/api/v3` on the same host. */
    protected readonly restPathPrefix: string[];
    /**
     * Release assets upload to a different host on github.com, and under `/api/uploads` on GitHub
     * Enterprise Server.
     */
    protected readonly uploadOrigin: string;
    protected readonly uploadPathPrefix: string[];
    /**
     * Deduped checks from recent searches, keyed by pull request, head commit, and GitHub's raw
     * check counts. Any new or finished run changes a count, so an unchanged key means the checks
     * haven't changed. Each search adds to it, and the oldest entries are dropped once it's full.
     */
    protected checksCache = new Map<string, Check[]>();
    constructor(params: Readonly<GitForgeParams>) {
        super(params, ForgeType.Github);
        const isGithubDotCom = this.host === defaultForgeHosts[ForgeType.Github];
        this.apiOrigin = isGithubDotCom ? 'https://api.github.com' : this.serverUrl.origin;
        this.graphqlPaths = isGithubDotCom
            ? [
                  'graphql',
              ]
            : [
                  ...this.serverUrl.basePaths,
                  'api',
                  'graphql',
              ];
        this.uploadOrigin = isGithubDotCom ? 'https://uploads.github.com' : this.apiOrigin;
        this.uploadPathPrefix = isGithubDotCom
            ? []
            : [
                  ...this.serverUrl.basePaths,
                  'api',
                  'uploads',
              ];
        this.restPathPrefix = isGithubDotCom
            ? []
            : [
                  'api',
                  'v3',
              ];
    }

    /**
     * Sends a GraphQL request with this forge's auth and errors already handled. Use this for
     * anything the unified API doesn't cover.
     *
     * @throws {@link GithubGraphqlError} When the response has errors.
     */
    public async graphql<const ResponseShape extends Shape>({
        query,
        responseShape,
        variables,
        isRetryable,
        isIgnoredError,
    }: Readonly<GithubGraphqlParams<ResponseShape>>) {
        const response = await forgeRequest({
            method: HttpMethod.Post,
            url: buildUrl(this.apiOrigin, {
                paths: this.graphqlPaths,
            }).href,
            headers: {
                Authorization: `Bearer ${(await this.getCredential()).token}`,
            },
            body: {
                query,
                variables,
            },
            isRetryable,
            ...this.requestDefaults,
        });
        const body = assertWrapValidShape(response.body, graphqlResponseShape);

        if (body.errors) {
            if (
                body.errors.some((error) => {
                    return error.type && githubRateLimitErrorTypes.includes(error.type);
                })
            ) {
                throw new RateLimitedError({
                    message: 'GitHub GraphQL rate limit reached.',
                    resetAt: extractRateLimitReset(response.headers),
                });
            }

            const partialData = isIgnoredError
                ? checkWrapValidShape(body.data, responseShape)
                : undefined;
            if (
                isIgnoredError &&
                partialData &&
                body.errors.every((error) => isIgnoredError(error, partialData))
            ) {
                return partialData;
            }
            throw new GithubGraphqlError({
                errors: body.errors,
            });
        }

        return assertWrapValidShape(body.data, responseShape);
    }

    protected override createRestHeaders(token: string) {
        return {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
        };
    }

    protected override resolveCapabilities() {
        return {
            [ForgeCapability.AddPendingReviewComments]: true,
            [ForgeCapability.FileReviewComments]: true,
            [ForgeCapability.FastForwardMerge]: false,
            [ForgeCapability.MarkFilesViewed]: true,
            [ForgeCapability.ReplyToThread]: true,
            [ForgeCapability.SetThreadResolved]: true,
            [ForgeCapability.SetReaction]: true,
            [ForgeCapability.RebaseMerge]: true,
            [ForgeCapability.TeamReviewRequests]: true,
            [ForgeCapability.ReleaseDraftsAndPrereleases]: true,
            [ForgeCapability.SetReleaseLatest]: true,
            [ForgeCapability.ReleaseAssets]: true,
            [ForgeCapability.CiRuns]: true,
            [ForgeCapability.DeleteCiRun]: true,
            [ForgeCapability.RerunFailedJobs]: true,
            [ForgeCapability.CiJobLogs]: true,
        };
    }

    public override async getCurrentUser() {
        const data = await this.graphql({
            query: `query { viewer { ${githubActorFields} } }`,
            responseShape: defineShape({
                viewer: githubActorShape,
            }),
            isRetryable: true,
        });
        return mapGithubActor(data.viewer);
    }

    public override async getRateLimit() {
        const data = await this.graphql({
            query: 'query { rateLimit { limit remaining resetAt } }',
            responseShape: defineShape({
                rateLimit: {
                    limit: 0,
                    remaining: 0,
                    resetAt: '',
                },
            }),
            isRetryable: true,
        });
        return {
            ...data.rateLimit,
            resetAt: createUtcFullDate(data.rateLimit.resetAt),
        } satisfies RateLimit;
    }

    public override async getRepo() {
        const data = await this.graphql({
            query: [
                'query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {',
                'url isArchived isPrivate deleteBranchOnMerge defaultBranchRef { name }',
                'mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed',
                `owner { ${githubActorFields} ... on Organization { name } }`,
                '} }',
            ].join(' '),
            variables: {
                owner: this.requireRepo().owner,
                name: this.requireRepo().name,
            },
            responseShape: defineShape({
                repository: {
                    url: '',
                    isArchived: false,
                    isPrivate: false,
                    deleteBranchOnMerge: false,
                    /** `null` until the first push. */
                    defaultBranchRef: nullableShape(
                        defineShape({
                            name: '',
                        }),
                    ),
                    mergeCommitAllowed: false,
                    squashMergeAllowed: false,
                    rebaseMergeAllowed: false,
                    owner: githubActorShape,
                },
            }),
            isRetryable: true,
        });
        return {
            defaultBranch: data.repository.defaultBranchRef?.name || undefined,
            webUrl: data.repository.url,
            isArchived: data.repository.isArchived,
            isPrivate: data.repository.isPrivate,
            isBranchDeletedAfterMerge: data.repository.deleteBranchOnMerge,
            owner: mapGithubActor(data.repository.owner),
            allowedMergeMethods: {
                [MergeMethod.Merge]: data.repository.mergeCommitAllowed,
                [MergeMethod.Squash]: data.repository.squashMergeAllowed,
                [MergeMethod.Rebase]: data.repository.rebaseMergeAllowed,
                [MergeMethod.FastForward]: false,
            },
        } satisfies Repo;
    }

    protected override async getPullRequestByNumber(pullRequestNumber: number) {
        return await undefinedIfGraphqlNotFound(async () => {
            const data = await this.graphql({
                query: [
                    'query($owner: String!, $name: String!, $number: Int!) {',
                    `repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${githubPullRequestFields} } }`,
                    '}',
                ].join(' '),
                variables: {
                    owner: this.requireRepo().owner,
                    name: this.requireRepo().name,
                    number: pullRequestNumber,
                },
                responseShape: defineShape({
                    repository: {
                        pullRequest: githubPullRequestShape,
                    },
                }),
                isRetryable: true,
            });
            const pullRequest = mapGithubPullRequest({
                pullRequest: data.repository.pullRequest,
                host: this.host,
            });
            return {
                ...pullRequest,
                mergeBaseSha: await this.getMergeBaseSha(pullRequest),
            };
        }, 'pullRequest');
    }

    protected override async implementListPullRequests({
        state,
        headBranch,
        baseBranch,
        isReviewRequested,
        sort = PullRequestSort.CreatedDescending,
        maxCount = Infinity,
        include,
        ignoredCheckNames,
    }: Readonly<ListPullRequestsParams>) {
        const {items, isTruncated} = isReviewRequested
            ? await this.searchReviewRequestedPullRequests({
                  state,
                  headBranch,
                  baseBranch,
                  sort,
                  maxCount,
              })
            : await collectConnection({
                  maxCount,
                  fetchConnection: async (connectionVariables) => {
                      const data = await this.graphql({
                          query: [
                              'query($owner: String!, $name: String!, $first: Int!, $after: String, $states: [PullRequestState!], $headRefName: String, $baseRefName: String, $orderBy: IssueOrder) {',
                              `repository(owner: $owner, name: $name) { pullRequests(first: $first, after: $after, states: $states, headRefName: $headRefName, baseRefName: $baseRefName, orderBy: $orderBy) { ${githubConnectionPageFields} nodes { ${githubPullRequestFields} } } }`,
                              '}',
                          ].join(' '),
                          variables: {
                              owner: this.requireRepo().owner,
                              name: this.requireRepo().name,
                              ...connectionVariables,
                              states: state
                                  ? [
                                        githubPullRequestStates[state],
                                    ]
                                  : undefined,
                              headRefName: headBranch,
                              baseRefName: baseBranch,
                              orderBy: githubOrders[sort],
                          },
                          responseShape: defineShape({
                              repository: {
                                  pullRequests: pullRequestPageShape,
                              },
                          }),
                          isRetryable: true,
                      });
                      return data.repository.pullRequests;
                  },
                  /**
                   * `baseRefName` can only match this repo's branches, so only forks need
                   * filtering.
                   */
                  isWanted: headBranch
                      ? (node) => {
                            return matchesBranchFilters(
                                mapGithubPullRequest({
                                    pullRequest: node,
                                    host: this.host,
                                }),
                                {
                                    headBranch,
                                },
                            );
                        }
                      : undefined,
              });

        return {
            items: (
                await this.addIncludes({
                    pullRequests: items,
                    include,
                    ignoredCheckNames,
                })
            ).items,
            isTruncated,
        };
    }

    protected override async implementSearchPullRequests({
        maxCount = Infinity,
        include,
        ignoredCheckNames,
        ...searchParams
    }: Readonly<SearchPullRequestsParams>) {
        const query = createGithubSearchQuery({
            ...searchParams,
            host: this.host,
        });
        if (query == undefined) {
            return {
                items: [],
                isTruncated: false,
                rateLimit: undefined,
            };
        }

        const {pages, isTruncated} = await collectSearchPages({
            maxCount,
            pageSize: searchPageSize,
            fetchSearchPage: async (connectionVariables) => {
                return await this.graphql({
                    query: [
                        'query($query: String!, $first: Int!, $after: String) {',
                        githubRateLimitFields,
                        'search(query: $query, type: ISSUE, first: $first, after: $after) {',
                        `issueCount ${githubConnectionPageFields}`,
                        `nodes { ... on PullRequest { ${githubPullRequestFields} } }`,
                        '} }',
                    ].join(' '),
                    variables: {
                        query,
                        ...connectionVariables,
                    },
                    responseShape: defineShape({
                        rateLimit: githubRateLimitShape,
                        search: {
                            issueCount: 0,
                            pageInfo: githubPageInfoShape,
                            nodes: [
                                nullableShape(githubPullRequestShape),
                            ],
                        },
                    }),
                    isIgnoredError: isSkippedSearchNodeError,
                    isRetryable: true,
                });
            },
        });

        const included = await this.addIncludes({
            pullRequests: pages.flatMap((page) => page.search.nodes).filter(check.isTruthy),
            include,
            ignoredCheckNames,
        });

        const rateLimits = [
            ...pages.map((page) => page.rateLimit),
            ...included.rateLimits,
        ];
        /** Includes are fetched concurrently, so the lowest `remaining` is the latest one. */
        const latestRateLimit = rateLimits.reduce((latest, rateLimit) => {
            return rateLimit.remaining < latest.remaining ? rateLimit : latest;
        });

        return {
            items: included.items,
            isTruncated,
            rateLimit: {
                cost: rateLimits.reduce((total, rateLimit) => total + rateLimit.cost, 0),
                limit: latestRateLimit.limit,
                remaining: latestRateLimit.remaining,
                resetAt: createUtcFullDate(latestRateLimit.resetAt),
            },
        };
    }

    protected override async implementListReviews({
        pullRequestNumber,
        maxCount,
    }: Readonly<ListAuthoredItemsParams>) {
        const {items, isTruncated} = await this.collectPullRequestConnection({
            pullRequestNumber,
            connection: {
                name: 'reviews',
                nodeFields: githubReviewFields,
                nodeShape: githubReviewShape,
            },
            maxCount,
        });

        return {
            items: items.map(mapGithubReview),
            isTruncated,
        };
    }

    protected override async implementGetReview({reviewId}: Readonly<GetReviewParams>) {
        return await undefinedIfGraphqlNotFound(async () => {
            const data = await this.graphql({
                query: `query($id: ID!) { node(id: $id) { ... on PullRequestReview { ${githubReviewFields} } } }`,
                variables: {
                    id: reviewId,
                },
                responseShape: defineShape({
                    node: githubReviewShape,
                }),
                isRetryable: true,
            });
            return mapGithubReview(data.node);
        }, 'node');
    }

    protected override async implementListReviewComments({
        reviewId,
        maxCount = Infinity,
    }: Readonly<ListReviewCommentsParams>) {
        const {items, isTruncated} = await collectConnection({
            maxCount,
            fetchConnection: async (connectionVariables) => {
                const data = await this.graphql({
                    query: [
                        'query($id: ID!, $first: Int!, $after: String) {',
                        `node(id: $id) { ... on PullRequestReview { comments(first: $first, after: $after) { ${githubConnectionPageFields} nodes { ${githubReviewCommentFields} } } } }`,
                        '}',
                    ].join(' '),
                    variables: {
                        id: reviewId,
                        ...connectionVariables,
                    },
                    responseShape: defineShape({
                        node: {
                            comments: {
                                pageInfo: githubPageInfoShape,
                                nodes: [
                                    githubReviewCommentShape,
                                ],
                            },
                        },
                    }),
                    isRetryable: true,
                });
                return data.node.comments;
            },
        });

        return {
            items: items.map(mapGithubReviewComment),
            isTruncated,
        };
    }

    protected override async implementListIssueComments({
        pullRequestNumber,
        maxCount,
    }: Readonly<ListAuthoredItemsParams>) {
        const {items, isTruncated} = await this.collectPullRequestConnection({
            pullRequestNumber,
            connection: {
                name: 'comments',
                nodeFields: githubIssueCommentFields,
                nodeShape: githubIssueCommentShape,
            },
            maxCount,
        });

        return {
            items: items.map(mapGithubIssueComment),
            isTruncated,
        };
    }

    /**
     * `addPullRequestReview` can't create whole-file comments, so a review that has any is created
     * pending with its line comments, gets each file comment as its own thread, and is then
     * submitted.
     */
    protected override async implementCreateReview({
        pullRequestNumber,
        commitSha,
        verdict,
        body,
        comments,
    }: Readonly<CreateReviewParams>) {
        const fileComments = comments?.filter((comment) => comment.line == undefined) || [];
        const data = await this.graphql({
            query: `mutation($input: AddPullRequestReviewInput!) { addPullRequestReview(input: $input) { pullRequestReview { ${githubReviewFields} } } }`,
            variables: {
                input: {
                    pullRequestId: await this.getPullRequestId(pullRequestNumber),
                    commitOID: commitSha,
                    body,
                    event:
                        verdict && !fileComments.length ? githubReviewEvents[verdict] : undefined,
                    threads: comments
                        ?.filter((comment) => comment.line != undefined)
                        .map(createReviewThreadInput),
                },
            },
            responseShape: defineShape({
                addPullRequestReview: {
                    pullRequestReview: githubReviewShape,
                },
            }),
        });
        const review = omitAuthorRole(mapGithubReview(data.addPullRequestReview.pullRequestReview));

        if (!fileComments.length) {
            return review;
        }

        try {
            await this.implementAddPendingReviewComments({
                pullRequestNumber,
                reviewId: review.id,
                comments: fileComments,
            });
            return verdict
                ? await this.submitPendingReview({
                      pullRequestNumber,
                      reviewId: review.id,
                      verdict,
                      body,
                  })
                : review;
        } catch (error) {
            /** GitHub allows one pending review per user, so a leftover one blocks the next. */
            try {
                await this.deletePendingReview(review.id);
            } catch {
                /** The cleanup failure must not hide the error that made the cleanup necessary. */
            }
            throw error;
        }
    }

    protected override async implementAddPendingReviewComments({
        reviewId,
        comments,
    }: Readonly<AddPendingReviewCommentsParams>) {
        return await awaitedBlockingMap(comments, async (comment) => {
            const data = await this.graphql({
                query: `mutation($input: AddPullRequestReviewThreadInput!) { addPullRequestReviewThread(input: $input) { thread { comments(first: 1) { nodes { ${githubReviewCommentFields} } } } } }`,
                variables: {
                    input: {
                        pullRequestReviewId: reviewId,
                        ...createReviewThreadInput(comment),
                    },
                },
                responseShape: defineShape({
                    addPullRequestReviewThread: {
                        thread: {
                            comments: {
                                nodes: [
                                    githubReviewCommentShape,
                                ],
                            },
                        },
                    },
                }),
            });
            return omitAuthorRole(
                mapGithubReviewComment(
                    assertWrap.isDefined(data.addPullRequestReviewThread.thread.comments.nodes[0]),
                ),
            );
        });
    }

    public override async submitPendingReview({
        reviewId,
        verdict,
        body,
    }: Readonly<SubmitPendingReviewParams>) {
        const data = await this.graphql({
            query: `mutation($input: SubmitPullRequestReviewInput!) { submitPullRequestReview(input: $input) { pullRequestReview { ${githubReviewFields} } } }`,
            variables: {
                input: {
                    pullRequestReviewId: reviewId,
                    event: githubReviewEvents[verdict],
                    body,
                },
            },
            responseShape: defineShape({
                submitPullRequestReview: {
                    pullRequestReview: githubReviewShape,
                },
            }),
        });
        return omitAuthorRole(mapGithubReview(data.submitPullRequestReview.pullRequestReview));
    }

    public override async createIssueComment({
        pullRequestNumber,
        body,
    }: Readonly<CreateIssueCommentParams>) {
        const data = await this.graphql({
            query: `mutation($input: AddCommentInput!) { addComment(input: $input) { commentEdge { node { ${githubIssueCommentFields} } } } }`,
            variables: {
                input: {
                    subjectId: await this.getPullRequestId(pullRequestNumber),
                    body,
                },
            },
            responseShape: defineShape({
                addComment: {
                    commentEdge: {
                        node: githubIssueCommentShape,
                    },
                },
            }),
        });
        return omitAuthorRole(mapGithubIssueComment(data.addComment.commentEdge.node));
    }

    public override async updatePullRequest({
        pullRequestNumber,
        title,
        body,
    }: Readonly<UpdatePullRequestParams>) {
        const data = await this.graphql({
            query: `mutation($input: UpdatePullRequestInput!) { updatePullRequest(input: $input) { pullRequest { ${githubPullRequestFields} } } }`,
            variables: {
                input: {
                    pullRequestId: await this.getPullRequestId(pullRequestNumber),
                    title,
                    body,
                },
            },
            responseShape: defineShape({
                updatePullRequest: {
                    pullRequest: githubPullRequestShape,
                },
            }),
        });
        return mapGithubPullRequest({
            pullRequest: data.updatePullRequest.pullRequest,
            host: this.host,
        });
    }

    public override async addAssignees({
        pullRequestNumber,
        usernames,
    }: Readonly<AddAssigneesParams>) {
        await this.rest({
            method: HttpMethod.Post,
            paths: this.createRepoPaths([
                'issues',
                pullRequestNumber,
                'assignees',
            ]),
            body: {
                assignees: usernames,
            },
            responseShape: defineShape({
                number: 0,
            }),
        });
    }

    protected override async implementRequestReviewers({
        pullRequestNumber,
        usernames,
        teamSlugs,
    }: Readonly<RequestReviewersParams>) {
        await this.rest({
            method: HttpMethod.Post,
            paths: this.createRepoPaths([
                'pulls',
                pullRequestNumber,
                'requested_reviewers',
            ]),
            body: {
                reviewers: usernames,
                team_reviewers: teamSlugs,
            },
            responseShape: defineShape({
                number: 0,
            }),
        });
    }

    protected override async implementMarkFilesViewed({
        pullRequestNumber,
        paths,
    }: Readonly<MarkFilesViewedParams>) {
        const pullRequestId = await this.getPullRequestId(pullRequestNumber);

        const failedPaths = await awaitedBlockingMap(
            chunkArray(paths, {
                chunkSize: markFilesViewedBatchSize,
            }),
            async (batch) => {
                try {
                    await this.graphql({
                        query: [
                            'mutation($pullRequestId: ID!,',
                            batch
                                .map((path, index) => {
                                    return `$path${index}: String!`;
                                })
                                .join(', '),
                            ') {',
                            ...batch.map((path, index) => {
                                return `file${index}: markFileAsViewed(input: {pullRequestId: $pullRequestId, path: $path${index}}) { clientMutationId }`;
                            }),
                            '}',
                        ].join(' '),
                        variables: {
                            pullRequestId,
                            ...arrayToObject(batch, (path, index) => {
                                return {
                                    key: `path${index}`,
                                    value: path,
                                };
                            }),
                        },
                        responseShape: unknownShape(),
                        /** Marking a file that's already viewed is a no-op, so a retry is safe. */
                        isRetryable: true,
                    });
                    return [];
                } catch (error) {
                    /**
                     * GitHub still applies the other aliased mutations when one fails, and gives
                     * each failure an error whose `path` is just that alias.
                     */
                    const failedAliases =
                        error instanceof GithubGraphqlError
                            ? error.errors.map((entry) => {
                                  return entry.path?.length === 1 ? entry.path[0] : undefined;
                              })
                            : [];
                    const failedBatchPaths = batch.filter((path, index) => {
                        return failedAliases.includes(`file${index}`);
                    });

                    if (
                        failedBatchPaths.length &&
                        failedBatchPaths.length === failedAliases.length
                    ) {
                        return failedBatchPaths;
                    }
                    throw error;
                }
            },
        );

        return {
            failedPaths: failedPaths.flat(),
        };
    }

    protected override async implementGetPullRequestDetails({
        pullRequestNumber,
        ignoredCheckNames,
        include,
    }: Readonly<GetPullRequestDetailsParams>) {
        const details = await this.queryPullRequestDetails(pullRequestNumber);

        if (!details) {
            return undefined;
        }

        const pullRequest = details.pullRequest;
        const mappedPullRequest = mapGithubPullRequest({
            pullRequest,
            host: this.host,
        });
        const firstPageData = readGithubIncludeData({
            node: pullRequest,
            fragments: githubDetailsIncludeFragments,
        });
        const contexts = pullRequest.commits.nodes[0]?.commit.statusCheckRollup?.contexts;
        const [
            mergeBaseSha,
            labels,
            reviewRequests,
            reviews,
            threads,
            comments,
            listedChecks,
        ] = await Promise.all([
            this.getMergeBaseSha(mappedPullRequest),
            this.collectPullRequestConnection({
                pullRequestNumber,
                connection: {
                    name: 'labels',
                    nodeFields: 'name color',
                    nodeShape: githubLabelShape,
                },
                firstPage: pullRequest.labels,
            }),
            this.collectPullRequestConnection({
                pullRequestNumber,
                connection: {
                    name: 'reviewRequests',
                    nodeFields: reviewRequestNodeFields,
                    nodeShape: reviewRequestNodeShape,
                },
                firstPage: firstPageData[GithubIncludeFragment.ReviewRequests]?.reviewRequests,
            }),
            this.collectPullRequestConnection({
                pullRequestNumber,
                connection: {
                    name: 'reviews',
                    nodeFields: githubReviewFields,
                    nodeShape: githubReviewShape,
                },
                firstPage: firstPageData[GithubIncludeFragment.Reviews]?.reviews,
            }),
            this.collectReviewThreads({
                pullRequestNumber,
                firstPage: pullRequest.reviewThreads,
            }),
            this.collectPullRequestConnection({
                pullRequestNumber,
                connection: {
                    name: 'comments',
                    nodeFields: githubPullRequestCommentFields,
                    nodeShape: githubPullRequestCommentShape,
                },
                firstPage: pullRequest.comments,
            }),
            contexts?.pageInfo.hasNextPage
                ? this.listChecks(pullRequest.id)
                : {
                      checks: dedupeGithubChecks(contexts?.nodes || []),
                  },
        ]);
        const data = completeGithubIncludeData({
            data: firstPageData,
            reviewRequests: reviewRequests.items,
            reviews: reviews.items,
            threads: threads.items,
        });
        const replyOnlyReviewIds = await this.findReplyOnlyReviewIds(
            findUnclearGithubViewerReviewIds({
                data,
                viewerUsername: details.viewerUsername,
            }),
        );
        const mappedComments = comments.items.map(mapGithubPullRequestComment);
        const reactionUsers = include?.[ItemInclude.ReactionUsers]
            ? await this.readReactionUsers([
                  ...threads.items.flatMap((thread) => thread.comments),
                  ...mappedComments,
              ])
            : undefined;

        return {
            pullRequest: {
                ...mappedPullRequest,
                authorRole: mapGithubAuthorRole(pullRequest.authorAssociation),
                labels: labels.items.map(mapGithubLabel),
                mergeBaseSha,
                ...buildAllGithubIncludeFields({
                    pullRequest,
                    data,
                    checks: listedChecks.checks,
                    viewerUsername: details.viewerUsername,
                    replyOnlyReviewIds: replyOnlyReviewIds.ids,
                    ignoredCheckNames,
                }),
            } satisfies FullPullRequest & AuthorRoleFields,
            checks: listedChecks.checks,
            reviews: reviews.items.map(mapGithubReview),
            threads: threads.items.map((thread) => {
                return withReactionUsersInThread({
                    thread,
                    reactionUsers,
                });
            }),
            comments: mappedComments.map((comment) => {
                return withReactionUsers({
                    comment,
                    reactionUsers,
                });
            }),
        } satisfies PullRequestDetailsWithAnyIncludes;
    }

    protected override async implementListReviewThreads({
        pullRequestNumber,
        maxCount,
        include,
    }: Readonly<ListReviewThreadsParams>) {
        const {items, isTruncated} = await this.collectReviewThreads({
            pullRequestNumber,
            maxCount,
        });
        const reactionUsers = include?.[ItemInclude.ReactionUsers]
            ? await this.readReactionUsers(items.flatMap((thread) => thread.comments))
            : undefined;

        return {
            items: items.map((thread) => {
                return withReactionUsersInThread({
                    thread,
                    reactionUsers,
                });
            }),
            isTruncated,
        };
    }

    protected override async implementReplyToThread({
        threadId,
        body,
    }: Readonly<ReplyToThreadParams>) {
        const data = await this.graphql({
            query: `mutation($input: AddPullRequestReviewThreadReplyInput!) { addPullRequestReviewThreadReply(input: $input) { comment { ${githubPullRequestCommentFields} } } }`,
            variables: {
                input: {
                    pullRequestReviewThreadId: threadId,
                    body,
                },
            },
            responseShape: defineShape({
                addPullRequestReviewThreadReply: {
                    comment: githubPullRequestCommentShape,
                },
            }),
        });
        return omitAuthorRole(
            mapGithubPullRequestComment(data.addPullRequestReviewThreadReply.comment),
        );
    }

    protected override async implementSetThreadResolved({
        threadId,
        isResolved,
    }: Readonly<SetThreadResolvedParams>) {
        await this.graphql({
            query: `mutation($threadId: ID!) { ${isResolved ? 'resolveReviewThread' : 'unresolveReviewThread'}(input: {threadId: $threadId}) { thread { id } } }`,
            variables: {
                threadId,
            },
            responseShape: unknownShape(),
            /** Resolving a resolved thread, or unresolving an unresolved one, is a no-op. */
            isRetryable: true,
        });
    }

    protected override async implementSetReaction({
        commentId,
        reaction,
        hasReacted,
    }: Readonly<SetReactionParams>) {
        await this.graphql({
            query: `mutation($subjectId: ID!, $content: ReactionContent!) { ${hasReacted ? 'addReaction' : 'removeReaction'}(input: {subjectId: $subjectId, content: $content}) { clientMutationId } }`,
            variables: {
                subjectId: commentId,
                content: githubReactionContents[reaction],
            },
            responseShape: unknownShape(),
            /** Adding a reaction that exists, or removing one that doesn't, is a no-op. */
            isRetryable: true,
        });
    }

    protected override async implementMergePullRequest({
        pullRequestNumber,
        method,
        commitTitle,
        commitMessage,
        expectedHeadSha,
        isBranchDeletedAfter,
        isAutoMerge,
    }: Readonly<MergePullRequestParams>) {
        const mergeMethod = assertWrap.isDefined(githubMergeMethods[method]);
        const target = await this.readMergeTarget(pullRequestNumber);

        if (isAutoMerge) {
            if (isBranchDeletedAfter && !(await this.isBranchDeletedOnMerge())) {
                throw new Error(
                    'GitHub can only delete a head branch after an auto-merge when the repo has "Automatically delete head branches" turned on.',
                );
            }
            await this.enableAutoMerge({
                pullRequestNumber,
                pullRequestId: target.id,
                mergeMethod,
                commitTitle,
                commitMessage,
                expectedHeadSha,
            });
            return {
                isMerged: false,
            };
        }

        try {
            await this.rest({
                method: HttpMethod.Put,
                paths: this.createRepoPaths([
                    'pulls',
                    pullRequestNumber,
                    'merge',
                ]),
                body: {
                    merge_method: mergeMethod,
                    commit_title: commitTitle,
                    commit_message: commitMessage,
                    sha: expectedHeadSha,
                },
                responseShape: defineShape({
                    merged: false,
                }),
            });
        } catch (error) {
            if (!(error instanceof ForgeHttpError)) {
                throw error;
            }

            const reason = mergeBlockedReasons[error.status];

            if (!reason) {
                throw error;
            }

            throw createMergeBlockedError({
                pullRequestNumber,
                reason,
                responseBody: error.responseBody,
            });
        }

        if (isBranchDeletedAfter && !target.isCrossRepository) {
            await this.deleteBranch(target.headRefName);
        }

        return {
            isMerged: true,
        };
    }

    /** A pull request's node id, for GraphQL mutations, and what's needed to delete its branch. */
    protected async readMergeTarget(pullRequestNumber: number) {
        const data = await this.graphql({
            query: 'query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { id headRefName isCrossRepository } } }',
            variables: {
                owner: this.requireRepo().owner,
                name: this.requireRepo().name,
                number: pullRequestNumber,
            },
            responseShape: defineShape({
                repository: {
                    pullRequest: {
                        id: '',
                        headRefName: '',
                        isCrossRepository: false,
                    },
                },
            }),
            isRetryable: true,
        });
        return data.repository.pullRequest;
    }

    /** Whether GitHub deletes a pull request's head branch itself once it merges. */
    protected async isBranchDeletedOnMerge() {
        const repo = await this.rest({
            method: HttpMethod.Get,
            paths: this.createRepoPaths([]),
            responseShape: defineShape({
                delete_branch_on_merge: optionalShape(false, {
                    alsoUndefined: true,
                }),
            }),
            isRetryable: true,
        });
        return !!repo.delete_branch_on_merge;
    }

    /** Never retried. GitHub refuses when the pull request can already merge, or auto-merge is off. */
    protected async enableAutoMerge({
        pullRequestNumber,
        pullRequestId,
        mergeMethod,
        commitTitle,
        commitMessage,
        expectedHeadSha,
    }: Readonly<{
        pullRequestNumber: number;
        pullRequestId: string;
        mergeMethod: string;
        commitTitle: string | undefined;
        commitMessage: string | undefined;
        expectedHeadSha: string | undefined;
    }>) {
        try {
            await this.graphql({
                query: 'mutation($input: EnablePullRequestAutoMergeInput!) { enablePullRequestAutoMerge(input: $input) { pullRequest { id } } }',
                variables: {
                    input: {
                        pullRequestId,
                        mergeMethod: mergeMethod.toUpperCase(),
                        commitHeadline: commitTitle,
                        commitBody: commitMessage,
                        expectedHeadOid: expectedHeadSha,
                    },
                },
                responseShape: unknownShape(),
            });
        } catch (error) {
            if (!(error instanceof GithubGraphqlError)) {
                throw error;
            }

            throw createMergeBlockedError({
                pullRequestNumber,
                reason: 'GitHub refused to schedule the merge',
                responseBody: {
                    message: error.errors.map((entry) => entry.message).join(' '),
                },
            });
        }
    }

    /**
     * Deletes a branch of this repo. A branch that's already gone, or that the repo's own
     * "Automatically delete head branches" setting just deleted, is fine.
     */
    protected async deleteBranch(branch: string) {
        try {
            await this.rest({
                method: HttpMethod.Delete,
                paths: this.createRepoPaths([
                    'git',
                    'refs',
                    'heads',
                    ...branch.split('/'),
                ]),
                responseShape: unknownShape(),
            });
        } catch (error) {
            if (
                !(error instanceof ForgeHttpError) ||
                (error.status !== HttpStatus.NotFound &&
                    error.status !== HttpStatus.UnprocessableContent)
            ) {
                throw error;
            }
        }
    }

    public override async createPullRequest({
        title,
        body,
        baseBranch,
        headBranch,
        headRepo,
        isDraft,
    }: Readonly<CreatePullRequestParams>) {
        const repo = this.requireRepo();
        const isFork =
            !!headRepo &&
            !isSameRepo({
                first: headRepo,
                second: repo,
            });
        const created = await this.rest({
            method: HttpMethod.Post,
            paths: this.createRepoPaths([
                'pulls',
            ]),
            body: {
                title,
                body,
                base: baseBranch,
                head: isFork ? `${headRepo.owner}:${headBranch}` : headBranch,
                /** Required for a fork in the same organization, where the owner can't pick a repo. */
                head_repo:
                    isFork && headRepo.owner.toLowerCase() === repo.owner.toLowerCase()
                        ? headRepo.name
                        : undefined,
                draft: isDraft,
            },
            responseShape: defineShape({
                number: 0,
            }),
        });
        return assertWrap.isDefined(await this.getPullRequestByNumber(created.number));
    }

    /**
     * GitHub lists a limited number of files for a pull request, so a larger one comes back cut off
     * without `isTruncated` being set.
     */
    public override async listChangedFiles({
        pullRequestNumber,
        maxCount = Infinity,
    }: Readonly<ListPullRequestItemsParams>) {
        return await collectPages({
            maxCount,
            fetchPage: async (cursor: number | undefined) => {
                const page = cursor ?? 1;
                const files = await this.rest({
                    method: HttpMethod.Get,
                    paths: this.createRepoPaths([
                        'pulls',
                        pullRequestNumber,
                        'files',
                    ]),
                    search: {
                        per_page: maxPageSize,
                        page,
                    },
                    responseShape: defineShape([
                        githubChangedFileShape,
                    ]),
                    isRetryable: true,
                });
                return {
                    items: files.map(mapGithubChangedFile),
                    nextCursor:
                        files.length === maxPageSize && page * maxPageSize < maxChangedFiles
                            ? page + 1
                            : undefined,
                };
            },
        });
    }

    public override async renderMarkdown({text}: Readonly<RenderMarkdownParams>) {
        /** The response is HTML, not JSON, so an empty one has no body at all. */
        const html = await this.rest({
            method: HttpMethod.Post,
            paths: [
                'markdown',
            ],
            body: {
                text,
                mode: 'gfm',
                context: `${this.requireRepo().owner}/${this.requireRepo().name}`,
            },
            responseShape: nullableShape(''),
            isRetryable: true,
        });
        return html || '';
    }

    protected override async implementGetFileContents({
        ref,
        path,
    }: Readonly<GetFileContentsParams>) {
        const file = await undefinedIfNotFound(
            this.rest({
                method: HttpMethod.Get,
                paths: this.createRepoPaths([
                    'contents',
                    ...path.split('/'),
                ]),
                search: {
                    ref,
                },
                responseShape: unknownShape(),
                isRetryable: true,
            }),
        );

        /** A directory is an array, and a submodule has no content. */
        if (!checkValidShape(file, githubFileContentsShape) || file.type === 'submodule') {
            return undefined;
        } else if (file.content && file.encoding === 'base64') {
            return decodeBase64(file.content);
        }

        /** The contents endpoint leaves out large files; the blobs endpoint has them. */
        const blob = await this.rest({
            method: HttpMethod.Get,
            paths: this.createRepoPaths([
                'git',
                'blobs',
                file.sha,
            ]),
            responseShape: defineShape({
                content: '',
            }),
            isRetryable: true,
        });
        return decodeBase64(blob.content);
    }

    public override async findPullRequestForCommit({
        commitSha,
    }: Readonly<FindPullRequestForCommitParams>) {
        const data = await this.graphql({
            query: [
                'query($owner: String!, $name: String!, $expression: String!) {',
                `repository(owner: $owner, name: $name) { object(expression: $expression) { ... on Commit { associatedPullRequests(first: ${maxPageSize}) { nodes { ${githubPullRequestFields} } } } } }`,
                '}',
            ].join(' '),
            variables: {
                owner: this.requireRepo().owner,
                name: this.requireRepo().name,
                expression: commitSha,
            },
            responseShape: defineShape({
                repository: {
                    object: nullableShape(
                        defineShape({
                            associatedPullRequests: {
                                nodes: [
                                    githubPullRequestShape,
                                ],
                            },
                        }),
                    ),
                },
            }),
            isRetryable: true,
        });
        const pullRequests = (data.repository.object?.associatedPullRequests.nodes || [])
            .map((pullRequest) => {
                return mapGithubPullRequest({
                    pullRequest,
                    host: this.host,
                });
            })
            /** These include pull requests into other repos, such as the upstream of a fork. */
            .filter((pullRequest) => {
                return isSameRepo({
                    first: pullRequest.baseRepo,
                    second: this.requireRepo(),
                });
            });

        return pickPullRequestForCommit(pullRequests);
    }

    public override async getReleaseByTag({tagName}: Readonly<GetReleaseByTagParams>) {
        try {
            return mapGithubRelease(
                await this.rest({
                    method: HttpMethod.Get,
                    paths: this.createRepoPaths([
                        'releases',
                        'tags',
                        tagName,
                    ]),
                    responseShape: githubReleaseShape,
                    isRetryable: true,
                }),
            );
        } catch (error) {
            if (!isNotFound(error)) {
                throw error;
            }
        }

        /** GitHub's by-tag lookup never returns drafts. Only listing releases includes them. */
        const listedRelease = await this.findListedRelease(tagName);
        return listedRelease ? mapGithubRelease(listedRelease) : undefined;
    }

    protected override async implementCreateRelease({
        tagName,
        targetCommitish,
        name,
        body,
        isDraft,
        isPrerelease,
        isLatest,
    }: Readonly<CreateReleaseParams>) {
        return mapGithubRelease(
            await this.rest({
                method: HttpMethod.Post,
                paths: this.createRepoPaths([
                    'releases',
                ]),
                body: {
                    tag_name: tagName,
                    target_commitish: targetCommitish,
                    name,
                    body,
                    draft: isDraft,
                    prerelease: isPrerelease,
                    make_latest: isLatest?.toString(),
                },
                responseShape: githubReleaseShape,
            }),
        );
    }

    protected override async implementUpdateRelease({
        releaseId,
        name,
        body,
        isDraft,
        isPrerelease,
        isLatest,
    }: Readonly<UpdateReleaseParams>) {
        return mapGithubRelease(
            await this.rest({
                method: HttpMethod.Patch,
                paths: this.createRepoPaths([
                    'releases',
                    releaseId,
                ]),
                body: {
                    name,
                    body,
                    draft: isDraft,
                    prerelease: isPrerelease,
                    make_latest: isLatest?.toString(),
                },
                responseShape: githubReleaseShape,
            }),
        );
    }

    protected override async implementUploadReleaseAsset({
        releaseId,
        name,
        contents,
        contentType,
    }: Readonly<UploadReleaseAssetParams>) {
        const response = await forgeRequest({
            method: HttpMethod.Post,
            url: buildUrl(
                this.uploadOrigin,
                {
                    paths: [
                        ...this.uploadPathPrefix,
                        'repos',
                        this.requireRepo().owner,
                        this.requireRepo().name,
                        'releases',
                        releaseId,
                        'assets',
                    ].map((path) => encodeURIComponent(path)),
                    search: {
                        name,
                    },
                },
                {
                    encoding: UrlEncoding.Encode,
                },
            ).href,
            headers: this.createRestHeaders((await this.getCredential()).token),
            rawBody: {
                contents: new Uint8Array(contents),
                contentType: contentType || 'application/octet-stream',
            },
            ...this.requestDefaults,
        });
        const asset = assertWrapValidShape(response.body, githubReleaseAssetShape);

        return {
            id: `${asset.id}`,
            name: asset.name,
            size: asset.size,
            downloadUrl: asset.browser_download_url,
        } satisfies ReleaseAsset;
    }

    /** Runs of every workflow, or of the one at `workflow`, newest first. */
    protected override async implementListCiRuns({
        workflow,
        branch,
        maxCount = Infinity,
    }: Readonly<ListCiRunsParams>) {
        return await collectPages({
            /** GitHub stops returning runs past its filtered-query limit when filtering by branch. */
            maxCount: branch ? Math.min(maxCount, maxFilteredCiRuns) : maxCount,
            fetchPage: async (
                cursor: Readonly<{page: number; pageSize: number}> | undefined,
                {neededCount},
            ) => {
                const page = cursor?.page ?? 1;
                /** `page` counts in units of `per_page`, so the first page's size is kept. */
                const pageSize = cursor?.pageSize ?? Math.min(maxPageSize, neededCount);
                const data = await this.rest({
                    method: HttpMethod.Get,
                    paths: this.createRepoPaths([
                        'actions',
                        ...(workflow
                            ? [
                                  'workflows',
                                  workflow,
                              ]
                            : []),
                        'runs',
                    ]),
                    search: {
                        branch,
                        per_page: pageSize,
                        page,
                    },
                    responseShape: defineShape({
                        total_count: 0,
                        workflow_runs: [
                            githubWorkflowRunShape,
                        ],
                    }),
                    isRetryable: true,
                });
                return {
                    items: data.workflow_runs.map(mapGithubWorkflowRun),
                    nextCursor:
                        page * pageSize < data.total_count
                            ? {
                                  page: page + 1,
                                  pageSize,
                              }
                            : undefined,
                };
            },
        });
    }

    protected override async implementListCiJobs({ciRunId}: Readonly<CiRunIdParams>) {
        return (
            await collectPages({
                fetchPage: async (cursor: number | undefined) => {
                    const page = cursor ?? 1;
                    const data = await this.rest({
                        method: HttpMethod.Get,
                        paths: this.createRepoPaths([
                            'actions',
                            'runs',
                            ciRunId,
                            'jobs',
                        ]),
                        search: {
                            per_page: maxPageSize,
                            page,
                        },
                        responseShape: defineShape({
                            total_count: 0,
                            jobs: [
                                githubWorkflowJobShape,
                            ],
                        }),
                        isRetryable: true,
                    });
                    return {
                        items: data.jobs.map(mapGithubWorkflowJob),
                        nextCursor: page * maxPageSize < data.total_count ? page + 1 : undefined,
                    };
                },
            })
        ).items;
    }

    protected override async implementDeleteCiRun({ciRunId}: Readonly<CiRunIdParams>) {
        await this.rest({
            method: HttpMethod.Delete,
            paths: this.createRepoPaths([
                'actions',
                'runs',
                ciRunId,
            ]),
            responseShape: unknownShape(),
        });
    }

    protected override async implementRerunFailedJobs({ciRunId}: Readonly<CiRunIdParams>) {
        await this.rest({
            method: HttpMethod.Post,
            paths: this.createRepoPaths([
                'actions',
                'runs',
                ciRunId,
                'rerun-failed-jobs',
            ]),
            responseShape: unknownShape(),
        });
    }

    protected override async implementGetJobLog({jobId}: Readonly<GetJobLogParams>) {
        const {bytes} = await this.requestBytes({
            method: HttpMethod.Get,
            paths: this.createRepoPaths([
                'actions',
                'jobs',
                jobId,
                'logs',
            ]),
            isRetryable: true,
        });
        return new TextDecoder().decode(bytes);
    }

    /**
     * Re-runs one job from a finished workflow run, and the jobs it depends on. Never retried.
     *
     * @param jobId A {@link CiJob.id}.
     */
    public async rerunWorkflowJob({jobId}: Readonly<{jobId: CiJob['id']}>) {
        await this.rest({
            method: HttpMethod.Post,
            paths: this.createRepoPaths([
                'actions',
                'jobs',
                jobId,
                'rerun',
            ]),
            responseShape: unknownShape(),
        });
    }

    /** `undefined` when the pull request doesn't exist. */
    protected async queryPullRequestDetails(pullRequestNumber: number) {
        return await undefinedIfGraphqlNotFound(async () => {
            const data = await this.graphql({
                query: [
                    'query($owner: String!, $name: String!, $pullRequestNumber: Int!) {',
                    'viewer { login }',
                    `repository(owner: $owner, name: $name) { pullRequest(number: $pullRequestNumber) { ${githubPullRequestDetailsFields} } }`,
                    '}',
                ].join(' '),
                variables: {
                    owner: this.requireRepo().owner,
                    name: this.requireRepo().name,
                    pullRequestNumber,
                },
                responseShape: defineShape({
                    viewer: {
                        login: '',
                    },
                    repository: {
                        pullRequest: githubPullRequestDetailsShape,
                    },
                }),
                isRetryable: true,
            });
            return {
                pullRequest: data.repository.pullRequest,
                viewerUsername: data.viewer.login,
            };
        }, 'pullRequest');
    }

    /**
     * Every node in one of the pull request's connections, such as `reviews`. Pass `firstPage` when
     * an earlier query already fetched it.
     */
    protected async collectPullRequestConnection<const NodeShape extends Shape>({
        pullRequestNumber,
        connection,
        firstPage,
        maxCount = Infinity,
    }: Readonly<
        {
            pullRequestNumber: number;
            connection: GithubConnectionSelection<NodeShape>;
        } & PartialWithUndefined<{
            firstPage: {
                pageInfo: typeof githubPageInfoShape.runtimeType;
                nodes: RuntimeTypeOf<NodeShape>[];
            };
            maxCount: number;
        }>
    >) {
        return await collectConnection({
            maxCount,
            fetchConnection: async (connectionVariables) => {
                if (firstPage && connectionVariables.after == undefined) {
                    return firstPage;
                }

                const data = await this.graphql({
                    query: [
                        'query($owner: String!, $name: String!, $number: Int!, $first: Int!, $after: String) {',
                        `repository(owner: $owner, name: $name) { pullRequest(number: $number) { connection: ${connection.name}(first: $first, after: $after) { ${githubConnectionPageFields} nodes { ${connection.nodeFields} } } } }`,
                        '}',
                    ].join(' '),
                    variables: {
                        owner: this.requireRepo().owner,
                        name: this.requireRepo().name,
                        number: pullRequestNumber,
                        ...connectionVariables,
                    },
                    responseShape: defineShape({
                        repository: {
                            pullRequest: {
                                connection: {
                                    pageInfo: githubPageInfoShape,
                                    nodes: [
                                        unknownShape(),
                                    ],
                                },
                            },
                        },
                    }),
                    isRetryable: true,
                });
                return {
                    pageInfo: data.repository.pullRequest.connection.pageInfo,
                    nodes: data.repository.pullRequest.connection.nodes.map((node) => {
                        return assertWrapValidShape(node, connection.nodeShape);
                    }),
                };
            },
        });
    }

    /** Review threads with all of their comments, even past the comments fetched with each thread. */
    protected async collectReviewThreads({
        pullRequestNumber,
        firstPage,
        maxCount,
    }: Readonly<
        {
            pullRequestNumber: number;
        } & PartialWithUndefined<{
            firstPage: {
                pageInfo: typeof githubPageInfoShape.runtimeType;
                nodes: GithubReviewThread[];
            };
            maxCount: number;
        }>
    >) {
        const {items, isTruncated} = await this.collectPullRequestConnection({
            pullRequestNumber,
            connection: {
                name: 'reviewThreads',
                nodeFields: githubReviewThreadFields,
                nodeShape: githubReviewThreadShape,
            },
            firstPage,
            maxCount,
        });

        return {
            items: await Promise.all(
                items.map(async (thread) => {
                    return mapGithubReviewThread({
                        thread,
                        comments: (await this.collectThreadComments(thread)).items,
                    });
                }),
            ),
            isTruncated,
        };
    }

    /**
     * Every comment in `thread`, fetching the pages past the ones the thread query already
     * returned.
     */
    protected async collectThreadComments(thread: Readonly<GithubReviewThread>) {
        return await collectConnection({
            maxCount: Infinity,
            fetchConnection: async (connectionVariables) => {
                if (connectionVariables.after == undefined) {
                    return thread.comments;
                }

                const data = await this.graphql({
                    query: [
                        'query($id: ID!, $first: Int!, $after: String) {',
                        `node(id: $id) { ... on PullRequestReviewThread { comments(first: $first, after: $after) { ${githubConnectionPageFields} nodes { ${githubThreadCommentFields} } } } }`,
                        '}',
                    ].join(' '),
                    variables: {
                        id: thread.id,
                        ...connectionVariables,
                    },
                    responseShape: defineShape({
                        node: {
                            comments: {
                                pageInfo: githubPageInfoShape,
                                nodes: [
                                    githubThreadCommentShape,
                                ],
                            },
                        },
                    }),
                    isRetryable: true,
                });
                return data.node.comments;
            },
        });
    }

    /** Pages through every release, newest first, until one has `tagName`. */
    protected async findListedRelease(tagName: string) {
        const {items} = await collectPages({
            fetchPage: async (cursor: number | undefined) => {
                const page = cursor ?? 1;
                const releases = await this.rest({
                    method: HttpMethod.Get,
                    paths: this.createRepoPaths([
                        'releases',
                    ]),
                    search: {
                        per_page: maxPageSize,
                        page,
                    },
                    responseShape: defineShape([
                        githubReleaseShape,
                    ]),
                    isRetryable: true,
                });
                return {
                    items: releases,
                    nextCursor:
                        releases.length < maxPageSize ||
                        releases.some((release) => release.tag_name === tagName)
                            ? undefined
                            : page + 1,
                };
            },
        });

        return items.find((release) => release.tag_name === tagName);
    }

    /**
     * Every check on the pull request's head commit, with re-runs removed, and the rate limit
     * reported by each request.
     */
    protected async listChecks(pullRequestId: string) {
        const {items: pages} = await collectPages({
            fetchPage: async (cursor: string | undefined) => {
                const data = await this.graphql({
                    query: githubCheckContextsPageQuery,
                    variables: {
                        pullRequestId,
                        first: maxPageSize,
                        after: cursor,
                    },
                    responseShape: githubCheckContextsPageShape,
                    isRetryable: true,
                });
                const contexts = data.node.commits.nodes[0]?.commit.statusCheckRollup?.contexts;

                return {
                    items: [
                        {
                            rateLimit: data.rateLimit,
                            contexts: contexts?.nodes || [],
                        },
                    ],
                    nextCursor: contexts ? readNextCursor(contexts.pageInfo) : undefined,
                };
            },
        });

        return {
            checks: dedupeGithubChecks(pages.flatMap((page) => page.contexts)),
            rateLimits: pages.map((page) => page.rateLimit),
        };
    }

    /**
     * Adds the includes selected in `include` to each pull request, with the rate limit reported by
     * each request that took.
     */
    protected async addIncludes({
        pullRequests,
        include,
        ignoredCheckNames,
    }: Readonly<{
        pullRequests: ReadonlyArray<Readonly<GithubPullRequestNode>>;
        include: Readonly<PullRequestIncludeSelection> | undefined;
        ignoredCheckNames: ReadonlyArray<string> | undefined;
    }>) {
        const includes = readSelectedIncludes(include);
        const fragments = selectGithubIncludeFragments(includes);

        if (!fragments.length || !pullRequests.length) {
            return {
                items: pullRequests.map((pullRequest) => {
                    return {
                        ...mapGithubPullRequest({
                            pullRequest,
                            host: this.host,
                        }),
                        authorRole: mapGithubAuthorRole(pullRequest.authorAssociation),
                    };
                }),
                rateLimits: [],
            };
        }

        const batches = await mapConcurrently({
            maxConcurrent: maxConcurrentIncludeRequests,
            items: chunkArray(pullRequests, {
                chunkSize: readGithubIncludeBatchSize(fragments),
            }),
            map: async (batch) => {
                return await this.graphql({
                    query: [
                        'query($ids: [ID!]!) {',
                        githubRateLimitFields,
                        'viewer { login }',
                        `nodes(ids: $ids) { ... on PullRequest { id ${createGithubIncludeFields(fragments)} } }`,
                        '}',
                    ].join(' '),
                    variables: {
                        ids: batch.map((pullRequest) => pullRequest.id),
                    },
                    responseShape: defineShape({
                        rateLimit: githubRateLimitShape,
                        viewer: {
                            login: '',
                        },
                        nodes: [
                            unknownShape(),
                        ],
                    }),
                    isRetryable: true,
                });
            },
        });
        const viewerUsername = assertWrap.isDefined(batches[0]).viewer.login;
        const includeNodes = batches.flatMap((batch) => batch.nodes);
        const previousChecksCache = this.checksCache;

        const collected = await mapConcurrently({
            maxConcurrent: maxConcurrentIncludeRequests,
            items: pullRequests.map((pullRequest, index) => {
                return {
                    pullRequest,
                    firstPageData: readGithubIncludeData({
                        node: includeNodes[index],
                        fragments,
                    }),
                };
            }),
            map: async ({pullRequest, firstPageData}) => {
                const [
                    reviewRequests,
                    reviews,
                    threads,
                ] = await Promise.all([
                    this.collectRemainingNodes({
                        pullRequestId: pullRequest.id,
                        connection: {
                            name: 'reviewRequests',
                            nodeFields: reviewRequestNodeFields,
                            nodeShape: reviewRequestNodeShape,
                        },
                        firstPage:
                            firstPageData[GithubIncludeFragment.ReviewRequests]?.reviewRequests,
                    }),
                    this.collectRemainingNodes({
                        pullRequestId: pullRequest.id,
                        connection: {
                            name: 'reviews',
                            nodeFields: githubReviewFields,
                            nodeShape: githubReviewShape,
                        },
                        firstPage: firstPageData[GithubIncludeFragment.Reviews]?.reviews,
                    }),
                    this.collectRemainingNodes({
                        pullRequestId: pullRequest.id,
                        connection: {
                            name: 'reviewThreads',
                            nodeFields: 'isResolved',
                            nodeShape: reviewThreadStateShape,
                        },
                        firstPage: firstPageData[GithubIncludeFragment.Threads]?.reviewThreads,
                    }),
                ]);
                const data = completeGithubIncludeData({
                    data: firstPageData,
                    reviewRequests: reviewRequests?.nodes,
                    reviews: reviews?.nodes,
                    threads: threads?.nodes,
                });
                const cacheKey = createGithubChecksCacheKey({
                    pullRequest,
                    data,
                });
                const isListingChecks = isListingGithubChecks({
                    data,
                    includes,
                });
                const cachedChecks = isListingChecks
                    ? previousChecksCache.get(cacheKey)
                    : undefined;
                const listedChecks =
                    isListingChecks && !cachedChecks
                        ? await this.listChecks(pullRequest.id)
                        : undefined;

                return {
                    pullRequest,
                    data,
                    cacheKey,
                    checks: cachedChecks || listedChecks?.checks,
                    rateLimits: [
                        ...(reviewRequests?.rateLimits || []),
                        ...(reviews?.rateLimits || []),
                        ...(threads?.rateLimits || []),
                        ...(listedChecks?.rateLimits || []),
                    ],
                };
            },
        });

        const replyOnlyReviewIds = includes.includes(PullRequestInclude.Reviews)
            ? await this.findReplyOnlyReviewIds(
                  collected.flatMap((entry) => {
                      return findUnclearGithubViewerReviewIds({
                          data: entry.data,
                          viewerUsername,
                      });
                  }),
              )
            : {
                  ids: [],
                  rateLimits: [],
              };

        const newCacheEntries = collected.flatMap((entry) => {
            return entry.checks
                ? [
                      [
                          entry.cacheKey,
                          entry.checks,
                      ] as const,
                  ]
                : [];
        });
        const newCacheKeys = newCacheEntries.map(([key]) => key);
        this.checksCache = new Map(
            [
                ...[...this.checksCache].filter(([key]) => !newCacheKeys.includes(key)),
                ...newCacheEntries,
            ].slice(-maxCachedChecks),
        );

        return {
            items: collected.map((entry) => {
                return {
                    ...mapGithubPullRequest({
                        pullRequest: entry.pullRequest,
                        host: this.host,
                    }),
                    ...buildGithubIncludeFields({
                        includes,
                        context: {
                            pullRequest: entry.pullRequest,
                            data: entry.data,
                            checks: entry.checks,
                            viewerUsername,
                            replyOnlyReviewIds: replyOnlyReviewIds.ids,
                            ignoredCheckNames,
                        },
                    }),
                };
            }),
            rateLimits: [
                ...batches.map((batch) => batch.rateLimit),
                ...collected.flatMap((entry) => entry.rateLimits),
                ...replyOnlyReviewIds.rateLimits,
            ],
        };
    }

    /**
     * Every node in a pull request's connection, given its first page. Resolves to `undefined`
     * without a first page.
     */
    protected async collectRemainingNodes<const NodeShape extends Shape>({
        pullRequestId,
        connection,
        firstPage,
    }: Readonly<{
        pullRequestId: string;
        connection: GithubConnectionSelection<NodeShape>;
        firstPage:
            | Readonly<{
                  pageInfo: typeof githubPageInfoShape.runtimeType;
                  nodes: ReadonlyArray<RuntimeTypeOf<NodeShape>>;
              }>
            | undefined;
    }>) {
        if (!firstPage) {
            return undefined;
        }

        const {items: pages} = await collectPages({
            fetchPage: async (
                cursor: string | undefined,
            ): Promise<
                CollectPage<
                    {
                        rateLimit: typeof githubRateLimitShape.runtimeType | undefined;
                        nodes: RuntimeTypeOf<NodeShape>[];
                    },
                    string
                >
            > => {
                if (cursor == undefined) {
                    return {
                        items: [
                            {
                                rateLimit: undefined,
                                nodes: [
                                    ...firstPage.nodes,
                                ],
                            },
                        ],
                        nextCursor: readNextCursor(firstPage.pageInfo),
                    };
                }

                const data = await this.graphql({
                    query: [
                        'query($id: ID!, $first: Int!, $after: String) {',
                        githubRateLimitFields,
                        `node(id: $id) { ... on PullRequest { connection: ${connection.name}(first: $first, after: $after) { ${githubConnectionPageFields} nodes { ${connection.nodeFields} } } } }`,
                        '}',
                    ].join(' '),
                    variables: {
                        id: pullRequestId,
                        first: maxPageSize,
                        after: cursor,
                    },
                    responseShape: defineShape({
                        rateLimit: githubRateLimitShape,
                        node: {
                            connection: {
                                pageInfo: githubPageInfoShape,
                                nodes: [
                                    unknownShape(),
                                ],
                            },
                        },
                    }),
                    isRetryable: true,
                });

                return {
                    items: [
                        {
                            rateLimit: data.rateLimit,
                            nodes: data.node.connection.nodes.map((node) => {
                                return assertWrapValidShape(node, connection.nodeShape);
                            }),
                        },
                    ],
                    nextCursor: readNextCursor(data.node.connection.pageInfo),
                };
            },
        });

        return {
            nodes: pages.flatMap((page) => page.nodes),
            rateLimits: pages.map((page) => page.rateLimit).filter(check.isDefined),
        };
    }

    /**
     * Which of the given reviews only hold replies to existing threads, which GitHub records as
     * reviews too.
     */
    protected async findReplyOnlyReviewIds(reviewIds: ReadonlyArray<string>) {
        const batches = await awaitedBlockingMap(
            chunkArray(reviewIds, {
                chunkSize: maxPageSize,
            }),
            async (batch) => {
                return await this.graphql({
                    query: [
                        'query($ids: [ID!]!) {',
                        githubRateLimitFields,
                        `nodes(ids: $ids) { ... on PullRequestReview { id comments(first: ${maxPageSize}) { nodes { replyTo { id } } } } }`,
                        '}',
                    ].join(' '),
                    variables: {
                        ids: batch,
                    },
                    responseShape: defineShape({
                        rateLimit: githubRateLimitShape,
                        nodes: [
                            {
                                id: '',
                                comments: {
                                    nodes: [
                                        {
                                            replyTo: nullableShape(
                                                defineShape({
                                                    id: '',
                                                }),
                                            ),
                                        },
                                    ],
                                },
                            },
                        ],
                    }),
                    isRetryable: true,
                });
            },
        );

        return {
            ids: batches
                .flatMap((batch) => batch.nodes)
                .filter((review) => {
                    return (
                        !!review.comments.nodes.length &&
                        review.comments.nodes.every((comment) => comment.replyTo)
                    );
                })
                .map((review) => review.id),
            rateLimits: batches.map((batch) => batch.rateLimit),
        };
    }

    /** Pull requests in this repo that request a review from the current user, through search. */
    protected async searchReviewRequestedPullRequests({
        state,
        headBranch,
        baseBranch,
        sort,
        maxCount,
    }: Readonly<
        {
            sort: PullRequestSort;
            maxCount: number;
        } & Pick<ListPullRequestsParams, 'state' | 'headBranch' | 'baseBranch'>
    >) {
        /** Branch matches are filtered here, so each one counts toward `maxCount` only after. */
        const isFiltered = !!headBranch || !!baseBranch;
        const {pages, isTruncated} = await collectSearchPages({
            maxCount: isFiltered ? Infinity : maxCount,
            pageSize: maxPageSize,
            fetchSearchPage: async (connectionVariables) => {
                return await this.graphql({
                    query: [
                        'query($query: String!, $first: Int!, $after: String) {',
                        `search(query: $query, type: ISSUE, first: $first, after: $after) { issueCount ${githubConnectionPageFields} nodes { ... on PullRequest { ${githubPullRequestFields} } } }`,
                        '}',
                    ].join(' '),
                    variables: {
                        query: [
                            `repo:${this.requireRepo().owner}/${this.requireRepo().name}`,
                            'is:pr',
                            'review-requested:@me',
                            state ? searchStateQualifiers[state] : '',
                            headBranch ? `head:${headBranch}` : '',
                            baseBranch ? `base:${baseBranch}` : '',
                            searchSortQualifiers[sort],
                        ]
                            .filter(check.isTruthy)
                            .join(' '),
                        ...connectionVariables,
                    },
                    responseShape: defineShape({
                        search: {
                            issueCount: 0,
                            pageInfo: githubPageInfoShape,
                            nodes: [
                                nullableShape(githubPullRequestShape),
                            ],
                        },
                    }),
                    isIgnoredError: isSkippedSearchNodeError,
                    isRetryable: true,
                });
            },
        });

        const pullRequests = pages
            .flatMap((page) => page.search.nodes)
            .filter(check.isTruthy)
            .filter((node) => {
                return matchesBranchFilters(
                    mapGithubPullRequest({
                        pullRequest: node,
                        host: this.host,
                    }),
                    {
                        headBranch,
                        baseBranch,
                    },
                );
            });

        return isFiltered
            ? {
                  ...truncateItems(pullRequests, maxCount),
                  /** GitHub's search stops at its result limit, which can cut off matches. */
                  isTruncated: isTruncated || pullRequests.length > maxCount,
              }
            : {
                  items: pullRequests,
                  isTruncated,
              };
    }

    /**
     * The pull request's merge base, from REST since GraphQL doesn't report it. `undefined` when
     * GitHub can't compare the two commits.
     */
    protected async getMergeBaseSha({
        baseSha,
        headSha,
    }: Readonly<Pick<PullRequest, 'baseSha' | 'headSha'>>) {
        try {
            const comparison = await this.rest({
                method: HttpMethod.Get,
                paths: this.createRepoPaths([
                    'compare',
                    `${baseSha}...${headSha}`,
                ]),
                /** Only the merge base is needed, so skip all but one of the listed commits. */
                search: {
                    per_page: 1,
                },
                responseShape: defineShape({
                    merge_base_commit: {
                        sha: '',
                    },
                }),
                isRetryable: true,
            });
            return comparison.merge_base_commit.sha;
        } catch (error) {
            if (isNotFound(error)) {
                return undefined;
            }
            throw error;
        }
    }

    /** Deletes the viewer's pending review so a failed submission doesn't block the next one. */
    protected async deletePendingReview(reviewId: string) {
        await this.graphql({
            query: 'mutation($input: DeletePullRequestReviewInput!) { deletePullRequestReview(input: $input) { clientMutationId } }',
            variables: {
                input: {
                    pullRequestReviewId: reviewId,
                },
            },
            responseShape: unknownShape(),
        });
    }

    /** REST path segments under this forge's repo, such as `['pulls', 5]`. */
    protected createRepoPaths(paths: ReadonlyArray<string | number>) {
        return repoPaths({
            repo: this.requireRepo(),
            paths,
        });
    }

    /**
     * The users behind each reaction, fetched separately from the comments because GitHub's query
     * cost for them is too high to include in the main queries. Comments with no reactions are
     * skipped.
     */
    protected async readReactionUsers(
        comments: ReadonlyArray<Readonly<{id: string; reactions: ReadonlyArray<unknown>}>>,
    ) {
        const batches = await mapConcurrently({
            maxConcurrent: maxConcurrentIncludeRequests,
            items: chunkArray(
                comments.filter((comment) => comment.reactions.length).map((comment) => comment.id),
                {
                    chunkSize: reactionUsersBatchSize,
                },
            ),
            map: async (ids) => {
                return await this.graphql({
                    query: `query($ids: [ID!]!) { nodes(ids: $ids) { ... on Reactable { ${githubReactionUsersFields} } } }`,
                    variables: {
                        ids,
                    },
                    responseShape: defineShape({
                        nodes: [
                            nullableShape(githubReactionUsersShape),
                        ],
                    }),
                    isRetryable: true,
                });
            },
        });
        return mapGithubReactionUsers(
            batches.flatMap((batch) => batch.nodes).filter((node) => !!node),
        );
    }

    /** GraphQL mutations identify a pull request by its node id, not its number. */
    protected async getPullRequestId(pullRequestNumber: number) {
        const data = await this.graphql({
            query: 'query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { id } } }',
            variables: {
                owner: this.requireRepo().owner,
                name: this.requireRepo().name,
                number: pullRequestNumber,
            },
            responseShape: defineShape({
                repository: {
                    pullRequest: {
                        id: '',
                    },
                },
            }),
            isRetryable: true,
        });
        return data.repository.pullRequest.id;
    }
}
