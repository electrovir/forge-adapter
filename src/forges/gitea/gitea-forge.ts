// cspell:words leastupdate recentupdate commitish unresolve

import {assertWrap, check} from '@augment-vir/assert';
import {
    awaitedForEach,
    getEnumValues,
    getObjectTypedKeys,
    HttpMethod,
    HttpStatus,
    mapObjectValues,
    removeDuplicates,
    toMaybeNumber,
    wait,
    type MaybePromise,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {createUtcFullDate, isDateAfter, toUtcIsoString, type AnyDuration} from 'date-vir';
import {checkValidShape, defineShape, nullableShape, unknownShape} from 'object-shape-tester';
import {AuthorRole} from '../../data/author-role.js';
import {extractWorkflowFileName} from '../../data/ci.js';
import {ForgeCapability} from '../../data/forge-capability.js';
import {ForgeType} from '../../data/forge-type.js';
import {type ForgeUser} from '../../data/forge-user.js';
import {ItemInclude} from '../../data/item-include.js';
import {MergeMethod} from '../../data/merge-method.js';
import {type PullRequestDetailsWithAnyIncludes} from '../../data/pull-request-details.js';
import {
    PullRequestInclude,
    type PullRequestIncludeSelection,
    type PullRequestWithAnyIncludes,
} from '../../data/pull-request-include.js';
import {PullRequestSort, PullRequestState, type PullRequest} from '../../data/pull-request.js';
import {type RepoRef} from '../../data/repo-ref.js';
import {ReviewVerdict, type NewReviewComment} from '../../data/review.js';
import {ForgeHttpError} from '../../errors/forge-http.error.js';
import {addAuthorRole} from '../../forge/author-role-cache.js';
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
import {RestGitForge} from '../../forge/rest-git-forge.js';
import {collectPages, truncateItems} from '../../http/collect-pages.js';
import {
    createMergeBlockedError,
    hasHttpStatus,
    isNotFound,
    readErrorMessage,
    undefinedIfNotFound,
} from '../../http/forge-error-helpers.js';
import {mapConcurrently} from '../../http/map-concurrently.js';
import {repoPaths} from '../../http/repo-paths.js';
import {cacheCall, createConcurrencyLimiter} from '../../http/request-helpers.js';
import {isSameRepo} from '../../repo/is-same-repo.js';
import {giteaChangedFileShape, mapGiteaChangedFile} from './gitea-changed-file.js';
import {
    giteaCiJobPageShape,
    giteaCiRunPageShape,
    mapGiteaCiJob,
    mapGiteaCiRun,
} from './gitea-ci.js';
import {
    giteaBranchProtectionShape,
    giteaBranchShape,
    giteaDraftTitlePrefix,
    giteaIncludeBuilders,
    giteaTimelineEventShape,
    isVisibleGiteaReview,
    mapGiteaDiffStats,
    type GiteaBranchRules,
    type GiteaIncludeCallContext,
    type GiteaIncludeSources,
    type GiteaPullRequestDetails,
} from './gitea-pull-request-includes.js';
import {
    GiteaIssueState,
    giteaPullRequestDetailsShape,
    giteaPullRequestShape,
    giteaUserShape,
    mapGiteaPullRequest,
    mapGiteaUser,
    toGiteaStateFilter,
} from './gitea-pull-request.js';
import {giteaReleaseAssetShape, mapGiteaReleaseAsset} from './gitea-release-asset.js';
import {giteaReleaseShape, mapGiteaRelease} from './gitea-release.js';
import {giteaRepoShape, mapGiteaRepo} from './gitea-repo.js';
import {
    giteaReactionContents,
    giteaReactionShape,
    mapGiteaReactions,
    mapGiteaReviewThreads,
    mapGiteaThreadComment,
    parseGiteaThreadId,
} from './gitea-review-thread.js';
import {
    giteaIssueCommentShape,
    giteaReviewBodyPlaceholder,
    giteaReviewCommentShape,
    giteaReviewEvents,
    giteaReviewShape,
    GiteaReviewState,
    mapGiteaIssueComment,
    mapGiteaReview,
    mapGiteaReviewComment,
    sortGiteaReviewComments,
} from './gitea-review.js';
import {
    filterGiteaPullRequests,
    giteaCombinedStatusShape,
    giteaSearchedIssueShape,
    mapGiteaChecks,
    sortGiteaSearchedIssues,
    type GiteaSearchedIssue,
} from './gitea-search.js';

/** Gitea's default `MAX_RESPONSE_ITEMS`. Servers can set it lower, which paging handles. */
const pageSize = 50;

/**
 * Gitea has no bulk endpoints for what's fetched once per pull request or per comment, so those
 * requests are sent in batches of this size.
 */
const maxConcurrentRequests = 8;

/**
 * Most pages of search results a `searchPullRequests` call with client-side filters will list
 * before it stops looking for more matches.
 */
const maxFilteredSearchPageCount = 10;

/**
 * A server version's leading numbers, such as `{major: 1, minor: 27}` for `1.27.2`.
 *
 * @category Internal
 */
export type GiteaServerVersion = Readonly<{
    major: number;
    minor: number;
}>;

/**
 * The oldest server version that supports each capability: `true` for every version, `false` for
 * none.
 *
 * @category Internal
 */
export type GiteaCapabilityVersions = Readonly<
    Record<ForgeCapability, boolean | GiteaServerVersion>
>;

/**
 * The Gitea versions that added each capability's routes.
 *
 * @category Internal
 */
export const giteaCapabilityVersions: GiteaCapabilityVersions = {
    [ForgeCapability.AddPendingReviewComments]: true,
    [ForgeCapability.MarkFilesViewed]: false,
    /** `POST /repos/{owner}/{repo}/pulls/{index}/comments/{id}/replies` */
    [ForgeCapability.ReplyToThread]: {
        major: 1,
        minor: 27,
    },
    /** `POST /repos/{owner}/{repo}/pulls/comments/{id}/resolve` and `unresolve` */
    [ForgeCapability.SetThreadResolved]: {
        major: 1,
        minor: 26,
    },
    [ForgeCapability.SetReaction]: true,
    /** Gitea has no route for review comments on a whole file. */
    [ForgeCapability.FileReviewComments]: false,
    /** The `fast-forward-only` merge style, Gitea PR 28954. */
    [ForgeCapability.FastForwardMerge]: {
        major: 1,
        minor: 22,
    },
    [ForgeCapability.RebaseMerge]: true,
    [ForgeCapability.TeamReviewRequests]: true,
    [ForgeCapability.ReleaseDraftsAndPrereleases]: true,
    /** Gitea has no "latest release" setting. */
    [ForgeCapability.SetReleaseLatest]: false,
    /** `POST /repos/{owner}/{repo}/releases/{id}/assets` */
    [ForgeCapability.ReleaseAssets]: true,
    /**
     * `GET /repos/{owner}/{repo}/actions/runs`, `GET .../actions/runs/{run}/jobs`. The runs route
     * is the newer of the two.
     */
    [ForgeCapability.CiRuns]: {
        major: 1,
        minor: 25,
    },
    /** `DELETE /repos/{owner}/{repo}/actions/runs/{run}` */
    [ForgeCapability.DeleteCiRun]: {
        major: 1,
        minor: 25,
    },
    /** `POST /repos/{owner}/{repo}/actions/runs/{run}/rerun-failed-jobs` */
    [ForgeCapability.RerunFailedJobs]: {
        major: 1,
        minor: 26,
    },
    /** `GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs` */
    [ForgeCapability.CiJobLogs]: {
        major: 1,
        minor: 24,
    },
};

/**
 * Reads the leading numbers of a Gitea or Forgejo `/version`, ignoring anything after them, such as
 * the `+gitea-1.22.0` that Forgejo appends. `undefined` when it doesn't start with numbers.
 *
 * @category Internal
 */
export function parseGiteaServerVersion(version: string): GiteaServerVersion | undefined {
    const [
        ,
        major,
        minor,
    ] = /^(\d+)\.(\d+)/.exec(version) || [];

    return major && minor
        ? {
              major: Number(major),
              minor: Number(minor),
          }
        : undefined;
}

function isVersionAtLeast({
    version,
    minimum,
}: Readonly<{
    version: GiteaServerVersion;
    minimum: GiteaServerVersion;
}>) {
    return version.major === minimum.major
        ? version.minor >= minimum.minor
        : version.major > minimum.major;
}

const giteaPullSorts: Readonly<Record<PullRequestSort, string | undefined>> = {
    [PullRequestSort.CreatedAscending]: 'oldest',
    /** Gitea's default order. */
    [PullRequestSort.CreatedDescending]: undefined,
    [PullRequestSort.UpdatedAscending]: 'leastupdate',
    [PullRequestSort.UpdatedDescending]: 'recentupdate',
};

/** Whether a closed pull request matches a state filter, from its `merged` flag. */
const mergedStateFilters: Readonly<Record<PullRequestState, (isMerged: boolean) => boolean>> = {
    [PullRequestState.Open]() {
        return true;
    },
    [PullRequestState.Closed](isMerged) {
        return !isMerged;
    },
    [PullRequestState.Merged](isMerged) {
        return isMerged;
    },
};

/**
 * The boolean query params of Gitea's issue search that narrow results to the current user's
 * involvement.
 *
 * @category Internal
 */
export enum GiteaInvolvementFilter {
    Created = 'created',
    Assigned = 'assigned',
    Mentioned = 'mentioned',
    ReviewRequested = 'review_requested',
    Reviewed = 'reviewed',
}

/**
 * Gitea's search has no `involves` filter, so `isInvolved` runs one search per kind of involvement
 * and merges them.
 */
const involvementFilters = getEnumValues(GiteaInvolvementFilter);

const searchedIssuePageShape = defineShape([
    giteaSearchedIssueShape,
]);
const pullRequestPageShape = defineShape([
    giteaPullRequestDetailsShape,
]);
const reviewPageShape = defineShape([
    giteaReviewShape,
]);
/** An empty page is `null`. */
const timelinePageShape = defineShape(
    nullableShape([
        giteaTimelineEventShape,
    ]),
);
/** An empty list is `null`. */
const reactionListShape = defineShape(
    nullableShape([
        giteaReactionShape,
    ]),
);
const versionShape = defineShape({
    version: '',
});
const teamPageShape = defineShape([
    {
        id: 0,
    },
]);
const issueAssigneesShape = defineShape({
    assignees: nullableShape([
        giteaUserShape,
    ]),
});
const issueCommentListShape = defineShape([
    giteaIssueCommentShape,
]);
const reviewCommentListShape = defineShape([
    giteaReviewCommentShape,
]);
const changedFilePageShape = defineShape([
    giteaChangedFileShape,
]);
/** A directory is a list instead, which doesn't match. */
const giteaFileContentsShape = defineShape({
    type: '',
    size: 0,
    content: nullableShape(''),
});

/** The `type` of a Gitea `ContentsResponse` that holds regular file bytes. */
enum GiteaContentType {
    File = 'file',
}

const giteaMergeStyles: Readonly<Record<MergeMethod, string>> = {
    [MergeMethod.Merge]: 'merge',
    [MergeMethod.Squash]: 'squash',
    /** Gitea's `rebase` fast-forwards onto the rebased commits, like GitHub's rebase merge. */
    [MergeMethod.Rebase]: 'rebase',
    [MergeMethod.FastForward]: 'fast-forward-only',
};

const maxMergeRetries = 5;
/**
 * Gitea answers 405 for a merge that checks or settings forbid, and 409 for git-level failures.
 * Some 409s are a conflict description without a `message`.
 */
const mergeBlockedReasons: Readonly<Partial<Record<number, string>>> = {
    [HttpStatus.MethodNotAllowed]: 'the forge refused to merge it',
    [HttpStatus.Conflict]:
        'it conflicts with its base branch, or its head changed during the merge',
};

function createReviewCommentInput(comment: Readonly<NewReviewComment>) {
    return {
        path: comment.path,
        body: comment.body,
        new_position: comment.line,
    };
}

/** Gitea and Forgejo reject some reviews with a blank body, but never an approval. */
function fillReviewBody(body: string | undefined, verdict: ReviewVerdict | undefined) {
    return body || (verdict === ReviewVerdict.Approve ? undefined : giteaReviewBodyPlaceholder);
}

function isCreatedAfter(
    issue: Readonly<GiteaSearchedIssue>,
    createdAfter: SearchPullRequestsParams['createdAfter'],
) {
    return (
        !createdAfter ||
        isDateAfter({
            fullDate: createUtcFullDate(issue.created_at),
            relativeTo: createdAfter,
        })
    );
}

function matchesPullRequestFilters(
    pullRequest: Readonly<PullRequest>,
    {state, headBranch, baseBranch}: Readonly<ListPullRequestsParams>,
) {
    return (
        (!state || pullRequest.state === state) &&
        (!headBranch ||
            (pullRequest.headBranch === headBranch && !pullRequest.isCrossRepository)) &&
        (!baseBranch || pullRequest.baseBranch === baseBranch)
    );
}

/**
 * Params for {@link GiteaBaseForge.collectRestPages}.
 *
 * @category Internal
 */
export type GiteaRestPagesParams<RawItem> = {
    maxCount: number;
    /** Fetches one page, using `page` and `limit` as its query params. */
    fetchRawPage: (pageSearch: {page: number; limit: number}) => Promise<{
        headers: Headers;
        body: RawItem[];
    }>;
} & PartialWithUndefined<{
    /** Items it rejects don't count toward `maxCount`. */
    isWanted: (rawItem: RawItem) => boolean;
    /** Stops paging after a page this returns `true` for. */
    isLastPage: (rawItems: RawItem[]) => boolean;
}>;

/**
 * The implementation that {@link GiteaForge} and `ForgejoForge` share.
 *
 * @category Internal
 */
export abstract class GiteaBaseForge extends RestGitForge {
    public readonly forgeType: ForgeType.Gitea | ForgeType.Forgejo;

    protected readonly restPathPrefix = [
        'api',
        'v1',
    ];
    /**
     * Reviews are filtered by the current user, so it's looked up once and reused. Shared with the
     * forges from `forRepo`, since the user is per token.
     */
    protected readonly currentUserCache: {
        promise: Promise<ForgeUser> | undefined;
    } = {
        promise: undefined,
    };
    /**
     * Whether file comments on the same line in different reviews are separate threads. Gitea
     * merges them into one, Forgejo doesn't.
     */
    protected readonly isThreadPerReview: boolean = false;
    /** How long to wait before retrying a merge that the server asked to try again later. */
    protected readonly mergeRetryDelay: AnyDuration = {
        seconds: 2,
    };
    /** Which server versions {@link GiteaBaseForge.resolveCapabilities} turns each capability on for. */
    protected readonly capabilityVersions: GiteaCapabilityVersions = giteaCapabilityVersions;

    constructor(params: Readonly<GitForgeParams>, forgeType: ForgeType.Gitea | ForgeType.Forgejo) {
        super(params, forgeType);
        this.forgeType = forgeType;
    }

    public override async getCurrentUser() {
        this.currentUserCache.promise ||= this.fetchCurrentUser();

        try {
            return await this.currentUserCache.promise;
        } catch (error) {
            /** A failed lookup isn't kept, so the next call tries again. */
            this.currentUserCache.promise = undefined;
            throw error;
        }
    }

    /** Fetches the current user, skipping the cache that {@link getCurrentUser} keeps. */
    protected async fetchCurrentUser() {
        return mapGiteaUser(
            await this.rest({
                method: HttpMethod.Get,
                paths: [
                    'user',
                ],
                responseShape: giteaUserShape,
                isRetryable: true,
            }),
        );
    }

    /** Neither Gitea nor Forgejo has a rate-limit API. */
    public override getRateLimit() {
        return Promise.resolve(undefined);
    }

    public override async getRepo() {
        return mapGiteaRepo(
            await this.rest({
                method: HttpMethod.Get,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [],
                }),
                responseShape: giteaRepoShape,
                isRetryable: true,
            }),
        );
    }

    protected override async getPullRequestByNumber(pullRequestNumber: number) {
        const pullRequest = await undefinedIfNotFound(
            this.fetchPullRequest(this.requireRepo(), pullRequestNumber),
        );
        return pullRequest && mapGiteaPullRequest(pullRequest, this.host);
    }

    /** Reads the server's `/version`, since some routes only exist on newer servers. */
    protected override async resolveCapabilities() {
        const {version} = await this.rest({
            method: HttpMethod.Get,
            paths: [
                'version',
            ],
            responseShape: versionShape,
            isRetryable: true,
        });
        const serverVersion = parseGiteaServerVersion(version);

        return mapObjectValues(this.capabilityVersions, (capability, minimumVersion) => {
            return check.isBoolean(minimumVersion)
                ? minimumVersion
                : !!serverVersion &&
                      isVersionAtLeast({
                          version: serverVersion,
                          minimum: minimumVersion,
                      });
        });
    }

    protected override async implementListPullRequests({
        sort = PullRequestSort.CreatedDescending,
        maxCount = Infinity,
        include,
        ignoredCheckNames,
        ...filters
    }: Readonly<ListPullRequestsParams> = {}) {
        const callContext = this.createIncludeCallContext();

        if (filters.isReviewRequested) {
            /** Gitea's pull request list can't filter by review requests, but its search can. */
            const {items: issues} = await this.searchIssues({
                filterSets: [
                    {
                        [GiteaInvolvementFilter.ReviewRequested]: true,
                    },
                ],
                owner: this.requireRepo().owner,
                state: filters.state,
                sort,
                maxCount: Infinity,
            });
            const rawPullRequests = await Promise.all(
                issues
                    .filter((issue) => {
                        return isSameRepo({
                            first: {
                                host: this.requireRepo().host,
                                ...issue.repository,
                            },
                            second: this.requireRepo(),
                        });
                    })
                    .map(async (issue) => {
                        return await callContext.limit(async () => {
                            return await this.fetchPullRequest(this.requireRepo(), issue.number);
                        });
                    }),
            );
            const {items, isTruncated} = truncateItems(
                rawPullRequests.filter((rawPullRequest) => {
                    return matchesPullRequestFilters(
                        mapGiteaPullRequest(rawPullRequest, this.host),
                        filters,
                    );
                }),
                maxCount,
            );

            return {
                items: await this.addIncludes({
                    rawPullRequests: items,
                    isSinglePullRequest: true,
                    include,
                    ignoredCheckNames,
                    callContext,
                }),
                isTruncated,
            };
        }

        const {items, isTruncated} = await this.collectRestPages({
            maxCount,
            fetchRawPage: async (pageSearch) => {
                return await this.request({
                    method: HttpMethod.Get,
                    paths: repoPaths({
                        repo: this.requireRepo(),
                        paths: ['pulls'],
                    }),
                    search: {
                        state: toGiteaStateFilter(filters.state),
                        sort: giteaPullSorts[sort],
                        ...this.createBranchFilterSearch(filters),
                        ...pageSearch,
                    },
                    responseShape: pullRequestPageShape,
                    isRetryable: true,
                });
            },
            isWanted: (rawPullRequest) => {
                return matchesPullRequestFilters(
                    mapGiteaPullRequest(rawPullRequest, this.host),
                    filters,
                );
            },
        });

        return {
            items: await this.addIncludes({
                rawPullRequests: items,
                isSinglePullRequest: false,
                include,
                ignoredCheckNames,
                callContext,
            }),
            isTruncated,
        };
    }

    protected override async implementSearchPullRequests({
        state,
        isReviewRequested,
        isInvolved,
        isAssigned,
        isAuthored,
        isReviewedByViewer,
        isRequestedDirectly,
        isDraft,
        hasAssignees,
        repos,
        excludedRepos,
        isArchivedExcluded,
        not,
        createdAfter,
        sort = PullRequestSort.CreatedDescending,
        maxCount = Infinity,
        include,
        ignoredCheckNames,
    }: Readonly<SearchPullRequestsParams> = {}) {
        const hostRepos = repos?.filter((repo) => {
            return repo.host.toLowerCase() === this.host.toLowerCase();
        });
        if (hostRepos && !hostRepos.length) {
            return {
                items: [],
                isTruncated: false,
                rateLimit: undefined,
            };
        }

        const baseFilters = {
            /** Matches the current user's teams too, so `isRequestedDirectly` narrows it below. */
            [GiteaInvolvementFilter.ReviewRequested]:
                isReviewRequested || isRequestedDirectly || undefined,
            [GiteaInvolvementFilter.Assigned]: isAssigned || undefined,
            [GiteaInvolvementFilter.Created]: isAuthored || undefined,
            [GiteaInvolvementFilter.Reviewed]: isReviewedByViewer || undefined,
        };
        const hasClientFilters =
            isDraft != undefined ||
            hasAssignees != undefined ||
            !!repos ||
            !!excludedRepos ||
            !!isArchivedExcluded ||
            !!isRequestedDirectly ||
            !!not?.isAssigned ||
            !!not?.isAuthored ||
            !!not?.isReviewRequested;
        const callContext = this.createIncludeCallContext();
        const {items: issues, isTruncated: areIssuesTruncated} = await this.searchIssues({
            filterSets: isInvolved
                ? involvementFilters.map((filterName) => {
                      return {
                          ...baseFilters,
                          [filterName]: true,
                      };
                  })
                : [
                      baseFilters,
                  ],
            /** The search can only narrow to one owner. The exact repos are checked client-side. */
            owner:
                hostRepos && new Set(hostRepos.map((repo) => repo.owner.toLowerCase())).size === 1
                    ? hostRepos[0]?.owner
                    : undefined,
            state,
            createdAfter,
            sort,
            maxCount: hasClientFilters ? maxFilteredSearchPageCount * pageSize : maxCount,
        });
        const filterContext = hasClientFilters
            ? {
                  viewer: await this.getCurrentUser(),
                  viewerTeamIds: not?.isReviewRequested ? await callContext.getViewerTeamIds() : [],
              }
            : undefined;

        /**
         * Client-side filters can reject any of the pull requests fetched, so they're fetched in
         * batches until `maxCount` of them pass.
         */
        const {items: rawPullRequests, isTruncated: areResultsTruncated} = await collectPages({
            maxCount,
            fetchPage: async (cursor: number | undefined, {neededCount}) => {
                const offset = cursor ?? 0;
                const batch = issues.slice(
                    offset,
                    offset + Math.max(neededCount, maxConcurrentRequests),
                );
                const fetchedPullRequests = await Promise.all(
                    batch.map(async (issue) => {
                        return await callContext.limit(async () => {
                            return await this.fetchPullRequest(
                                {
                                    host: this.host,
                                    owner: issue.repository.owner,
                                    name: issue.repository.name,
                                },
                                issue.number,
                            );
                        });
                    }),
                );
                const nextOffset = offset + batch.length;

                return {
                    items: filterContext
                        ? filterGiteaPullRequests({
                              ...filterContext,
                              rawPullRequests: fetchedPullRequests,
                              host: this.host,
                              filters: {
                                  isDraft,
                                  hasAssignees,
                                  repos,
                                  excludedRepos,
                                  isArchivedExcluded,
                                  isRequestedDirectly,
                                  not,
                              },
                          })
                        : fetchedPullRequests,
                    nextCursor: nextOffset < issues.length ? nextOffset : undefined,
                };
            },
        });

        return {
            items: await this.addIncludes({
                rawPullRequests,
                isSinglePullRequest: true,
                include,
                ignoredCheckNames,
                callContext,
            }),
            isTruncated: areIssuesTruncated || areResultsTruncated,
            rateLimit: undefined,
        };
    }

    protected override async implementListReviews({
        pullRequestNumber,
        maxCount = Infinity,
        include,
    }: Readonly<ListAuthoredItemsParams>) {
        const viewer = await this.getCurrentUser();

        return await this.collectRestPages({
            maxCount,
            fetchRawPage: async (pageSearch) => {
                return await this.request({
                    method: HttpMethod.Get,
                    paths: repoPaths({
                        repo: this.requireRepo(),
                        paths: [
                            'pulls',
                            pullRequestNumber,
                            'reviews',
                        ],
                    }),
                    search: pageSearch,
                    responseShape: reviewPageShape,
                    isRetryable: true,
                });
            },
            mapItems: async (rawReviews) => {
                return await this.addAuthorRoles({
                    items: rawReviews.map((rawReview) => {
                        return assertWrap.isDefined(mapGiteaReview(rawReview));
                    }),
                    isSelected: include?.[ItemInclude.AuthorRoles],
                });
            },
            isWanted(rawReview) {
                return (
                    isVisibleGiteaReview(rawReview, viewer.username) &&
                    mapGiteaReview(rawReview) != undefined
                );
            },
        });
    }

    protected override async implementGetReview(params: Readonly<GetReviewParams>) {
        const review = await undefinedIfNotFound(this.fetchReview(params));

        if (
            !review ||
            (review.state === GiteaReviewState.Pending &&
                review.user?.login !== (await this.getCurrentUser()).username)
        ) {
            return undefined;
        }

        const mapped = mapGiteaReview(review);
        return mapped
            ? (
                  await this.addAuthorRoles({
                      items: [
                          mapped,
                      ],
                      isSelected: params.include?.[ItemInclude.AuthorRoles],
                  })
              )[0]
            : undefined;
    }

    /** With `authorRole`, every comment gets the role of the review's author. */
    protected override async implementListReviewComments({
        pullRequestNumber,
        reviewId,
        maxCount = Infinity,
        include,
    }: Readonly<ListReviewCommentsParams>) {
        const [
            comments,
            reviewAuthorRole,
        ] = await Promise.all([
            this.fetchReviewComments(pullRequestNumber, reviewId),
            include?.[ItemInclude.AuthorRoles]
                ? this.fetchReviewAuthorRole({
                      pullRequestNumber,
                      reviewId,
                  })
                : undefined,
        ]);

        return truncateItems(
            comments.map((comment) => {
                return {
                    ...mapGiteaReviewComment(comment),
                    authorRole: reviewAuthorRole,
                };
            }),
            maxCount,
        );
    }

    protected override async implementListIssueComments({
        pullRequestNumber,
        maxCount = Infinity,
        include,
    }: Readonly<ListAuthoredItemsParams>) {
        const {items, isTruncated} = truncateItems(
            (await this.fetchIssueComments(pullRequestNumber)).map(mapGiteaIssueComment),
            maxCount,
        );

        return {
            items: await this.addAuthorRoles({
                items,
                isSelected: include?.[ItemInclude.AuthorRoles],
            }),
            isTruncated,
        };
    }

    /**
     * Creating a submitted review while the current user has a pending one submits the pending
     * review instead, with these comments added to it.
     */
    protected override async implementCreateReview({
        pullRequestNumber,
        commitSha,
        verdict,
        body,
        comments,
    }: Readonly<CreateReviewParams>) {
        const review = await this.postReview({
            pullRequestNumber,
            body: {
                event: verdict ? giteaReviewEvents[verdict] : GiteaReviewState.Pending,
                body: fillReviewBody(body, verdict),
                commit_id: commitSha,
                comments,
            },
        });
        return assertWrap.isDefined(mapGiteaReview(review));
    }

    /**
     * Gitea has no endpoint for adding to a specific review: creating a pending review adds to the
     * current user's existing one. So `reviewId` must be the current user's pending review.
     */
    protected override async implementAddPendingReviewComments({
        pullRequestNumber,
        reviewId,
        comments,
    }: Readonly<AddPendingReviewCommentsParams>) {
        const [
            review,
            viewer,
            existingComments,
        ] = await Promise.all([
            this.fetchReview({
                pullRequestNumber,
                reviewId,
            }),
            this.getCurrentUser(),
            this.fetchReviewComments(pullRequestNumber, reviewId),
        ]);

        if (review.state !== GiteaReviewState.Pending || review.user?.login !== viewer.username) {
            throw new Error(
                `Review ${reviewId} isn't the current user's pending review, so comments can't be added to it.`,
            );
        }

        await awaitedForEach(comments, async (comment) => {
            await this.postReview({
                pullRequestNumber,
                body: {
                    event: GiteaReviewState.Pending,
                    /** Each pending post replaces the review's body. */
                    body: fillReviewBody(review.body, undefined),
                    commit_id: review.commit_id,
                    comments: [
                        comment,
                    ],
                },
            });
        });

        const existingIds = existingComments.map((comment) => comment.id);
        return (await this.fetchReviewComments(pullRequestNumber, reviewId))
            .filter((comment) => !existingIds.includes(comment.id))
            .toSorted((first, second) => first.id - second.id)
            .map(mapGiteaReviewComment);
    }

    public override async submitPendingReview({
        pullRequestNumber,
        reviewId,
        verdict,
        body,
    }: Readonly<SubmitPendingReviewParams>) {
        const review = await this.rest({
            method: HttpMethod.Post,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'pulls',
                    pullRequestNumber,
                    'reviews',
                    reviewId,
                ],
            }),
            body: {
                event: giteaReviewEvents[verdict],
                body: fillReviewBody(body, verdict),
            },
            responseShape: giteaReviewShape,
        });
        return assertWrap.isDefined(mapGiteaReview(review));
    }

    public override async createIssueComment({
        pullRequestNumber,
        body,
    }: Readonly<CreateIssueCommentParams>) {
        return mapGiteaIssueComment(
            await this.rest({
                method: HttpMethod.Post,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'issues',
                        pullRequestNumber,
                        'comments',
                    ],
                }),
                body: {
                    body,
                },
                responseShape: giteaIssueCommentShape,
            }),
        );
    }

    public override async updatePullRequest({
        pullRequestNumber,
        title,
        body,
    }: Readonly<UpdatePullRequestParams>) {
        return mapGiteaPullRequest(
            await this.rest({
                method: HttpMethod.Patch,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'pulls',
                        pullRequestNumber,
                    ],
                }),
                body: {
                    title,
                    body,
                },
                responseShape: giteaPullRequestShape,
            }),
            this.host,
        );
    }

    /** A draft is created with the title prefix that Gitea and Forgejo treat as a draft marker. */
    public override async createPullRequest({
        title,
        body,
        baseBranch,
        headBranch,
        headRepo,
        isDraft,
    }: Readonly<CreatePullRequestParams>) {
        return mapGiteaPullRequest(
            await this.rest({
                method: HttpMethod.Post,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: ['pulls'],
                }),
                body: {
                    title: isDraft ? `${giteaDraftTitlePrefix}${title}` : title,
                    body,
                    base: baseBranch,
                    head:
                        headRepo &&
                        !isSameRepo({
                            first: headRepo,
                            second: this.requireRepo(),
                        })
                            ? `${headRepo.owner}:${headBranch}`
                            : headBranch,
                },
                responseShape: giteaPullRequestShape,
            }),
            this.host,
        );
    }

    public override async listChangedFiles({
        pullRequestNumber,
        maxCount = Infinity,
    }: Readonly<ListPullRequestItemsParams>) {
        return await this.collectRestPages({
            maxCount,
            fetchRawPage: async (pageSearch) => {
                return await this.request({
                    method: HttpMethod.Get,
                    paths: repoPaths({
                        repo: this.requireRepo(),
                        paths: [
                            'pulls',
                            pullRequestNumber,
                            'files',
                        ],
                    }),
                    search: pageSearch,
                    responseShape: changedFilePageShape,
                    isRetryable: true,
                });
            },
            mapItems(rawFiles) {
                return rawFiles.map(mapGiteaChangedFile);
            },
        });
    }

    /**
     * Uses the `gfm` mode, which resolves mentions, relative links, and `owner/repo#123` references
     * against this repo on both Gitea and Forgejo. A bare `#123` stays plain text: Gitea's
     * `comment` mode links it, but Forgejo's links it to the wrong repo.
     */
    public override async renderMarkdown({text}: Readonly<RenderMarkdownParams>) {
        const html = await this.rest({
            method: HttpMethod.Post,
            paths: [
                'markdown',
            ],
            body: {
                Text: text,
                Mode: 'gfm',
                Context: [
                    this.requireRepo().owner,
                    this.requireRepo().name,
                ].join('/'),
            },
            responseShape: unknownShape(),
            /** Rendering changes nothing, so a retry is safe. */
            isRetryable: true,
        });

        /** Empty text renders to an empty body, which parses as `undefined`. */
        return check.isString(html) ? html : '';
    }

    /**
     * Reads the contents route, which has the file's bytes base64 encoded. Directories answer with
     * a list, and submodules with no content. A large file's content can come back empty or `null`
     * with its real `size`, so a file whose decoded length doesn't match its `size` is read from
     * the raw route instead.
     */
    protected override async implementGetFileContents({
        ref,
        path,
    }: Readonly<GetFileContentsParams>) {
        const contents = await undefinedIfNotFound(
            this.rest({
                method: HttpMethod.Get,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'contents',
                        ...path.split('/'),
                    ],
                }),
                search: {
                    ref,
                },
                responseShape: unknownShape(),
                isRetryable: true,
            }),
        );

        if (!checkValidShape(contents, giteaFileContentsShape)) {
            return undefined;
        }

        const decoded = check.isString(contents.content)
            ? Uint8Array.from(atob(contents.content), (character) => {
                  return assertWrap.isDefined(character.codePointAt(0));
              })
            : undefined;

        if (contents.type === GiteaContentType.File && decoded?.length !== contents.size) {
            return (
                await undefinedIfNotFound(
                    this.requestBytes({
                        method: HttpMethod.Get,
                        paths: repoPaths({
                            repo: this.requireRepo(),
                            paths: [
                                'raw',
                                ...path.split('/'),
                            ],
                        }),
                        search: {
                            ref,
                        },
                        isRetryable: true,
                    }),
                )
            )?.bytes;
        }

        return decoded;
    }

    /**
     * Servers without a route for adding assignees fall back to replacing them all, which drops an
     * assignee someone else adds in between.
     */
    public override async addAssignees(params: Readonly<AddAssigneesParams>) {
        try {
            await this.rest({
                method: HttpMethod.Post,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'issues',
                        params.pullRequestNumber,
                        'assignees',
                    ],
                }),
                body: {
                    assignees: params.usernames,
                },
                responseShape: unknownShape(),
            });
        } catch (error) {
            if (!isNotFound(error)) {
                throw error;
            }
            await this.addAssigneesByReplacing(params);
        }
    }

    protected override async implementRequestReviewers({
        pullRequestNumber,
        usernames,
        teamSlugs,
    }: Readonly<RequestReviewersParams>) {
        await this.rest({
            method: HttpMethod.Post,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'pulls',
                    pullRequestNumber,
                    'requested_reviewers',
                ],
            }),
            body: {
                reviewers: usernames,
                team_reviewers: teamSlugs,
            },
            responseShape: unknownShape(),
        });
    }

    /**
     * Reactions take one request per comment, since Gitea only lists them one comment at a time.
     * See {@link GiteaForge} for what the pull request's includes cost and miss.
     */
    protected override async implementGetPullRequestDetails({
        pullRequestNumber,
        ignoredCheckNames,
        include,
    }: Readonly<GetPullRequestDetailsParams>) {
        const [
            pullRequest,
            viewer,
        ] = await Promise.all([
            undefinedIfNotFound(this.fetchPullRequest(this.requireRepo(), pullRequestNumber)),
            this.getCurrentUser(),
        ]);

        if (!pullRequest) {
            return undefined;
        }

        const sources = this.createIncludeSources({
            rawPullRequest: pullRequest,
            isSinglePullRequest: true,
            ignoredCheckNames,
            callContext: this.createIncludeCallContext(),
        });
        const [
            checkFields,
            reviewFields,
            threadFields,
            diffStatFields,
            mergeStatusFields,
            readyAtFields,
            authorRoleFields,
            statuses,
            reviews,
            reviewComments,
            issueComments,
        ] = await Promise.all([
            giteaIncludeBuilders[PullRequestInclude.Checks](sources),
            giteaIncludeBuilders[PullRequestInclude.Reviews](sources),
            giteaIncludeBuilders[PullRequestInclude.Threads](sources),
            giteaIncludeBuilders[PullRequestInclude.DiffStats](sources),
            giteaIncludeBuilders[PullRequestInclude.MergeStatus](sources),
            giteaIncludeBuilders[PullRequestInclude.ReadyAt](sources),
            include?.[ItemInclude.AuthorRoles]
                ? giteaIncludeBuilders[PullRequestInclude.AuthorRoles](sources)
                : undefined,
            sources.getStatuses(),
            sources.getReviews(),
            sources.getReviewComments(),
            this.fetchIssueComments(pullRequestNumber),
        ]);
        const reactionsByCommentId = await this.fetchReactionsByCommentId(
            [
                ...reviewComments,
                ...issueComments,
            ].map((comment) => comment.id),
            viewer.username,
        );

        return {
            pullRequest: {
                ...mapGiteaPullRequest(pullRequest, this.host),
                ...checkFields,
                ...reviewFields,
                ...threadFields,
                ...diffStatFields,
                ...mergeStatusFields,
                ...readyAtFields,
                ...authorRoleFields,
            },
            checks: mapGiteaChecks(statuses),
            reviews: await this.addAuthorRoles({
                items: reviews
                    .filter((review) => isVisibleGiteaReview(review, viewer.username))
                    .map(mapGiteaReview)
                    .filter(check.isDefined),
                isSelected: include?.[ItemInclude.AuthorRoles],
            }),
            threads: await this.addThreadAuthorRoles({
                threads: mapGiteaReviewThreads({
                    comments: reviewComments.map((comment) => {
                        return {
                            comment,
                            reactions: assertWrap.isDefined(reactionsByCommentId.get(comment.id)),
                        };
                    }),
                    canToggleResolved: await this.canToggleResolved(pullRequest, viewer.username),
                    isThreadPerReview: this.isThreadPerReview,
                }),
                isSelected: include?.[ItemInclude.AuthorRoles],
            }),
            comments: await this.addAuthorRoles({
                items: issueComments.map((comment) => {
                    return {
                        ...mapGiteaIssueComment(comment),
                        reactions: assertWrap.isDefined(reactionsByCommentId.get(comment.id)),
                    };
                }),
                isSelected: include?.[ItemInclude.AuthorRoles],
            }),
        } satisfies PullRequestDetailsWithAnyIncludes;
    }

    /**
     * Gitea has no thread object, so threads are rebuilt from every review's comments the way its
     * "Files changed" view groups them: all comments on the same file and the same line of the same
     * side of the diff are one thread, across reviews on Gitea and per review on Forgejo. Its
     * resolved state is the first comment's. Thread ids are `<review id>/<first comment id>`.
     *
     * `canToggleResolved` is an estimate: it's `true` for the pull request's author and users who
     * can push to the repo, but Gitea also lets official reviewers resolve threads.
     */
    protected override async implementListReviewThreads({
        pullRequestNumber,
        maxCount = Infinity,
        include,
    }: Readonly<ListReviewThreadsParams>) {
        const viewer = await this.getCurrentUser();
        const [
            pullRequest,
            reviewComments,
        ] = await Promise.all([
            this.fetchPullRequest(this.requireRepo(), pullRequestNumber),
            this.collectReviewComments(pullRequestNumber, viewer.username),
        ]);
        const reactionsByCommentId = await this.fetchReactionsByCommentId(
            reviewComments.map((comment) => comment.id),
            viewer.username,
        );

        const {items, isTruncated} = truncateItems(
            mapGiteaReviewThreads({
                comments: reviewComments.map((comment) => {
                    return {
                        comment,
                        reactions: assertWrap.isDefined(reactionsByCommentId.get(comment.id)),
                    };
                }),
                canToggleResolved: await this.canToggleResolved(pullRequest, viewer.username),
                isThreadPerReview: this.isThreadPerReview,
            }),
            maxCount,
        );

        return {
            items: await this.addThreadAuthorRoles({
                threads: items,
                isSelected: include?.[ItemInclude.AuthorRoles],
            }),
            isTruncated,
        };
    }

    /** Needs a server that has the replies route. */
    protected override async implementReplyToThread({
        pullRequestNumber,
        threadId,
        body,
    }: Readonly<ReplyToThreadParams>) {
        const comment = await this.rest({
            method: HttpMethod.Post,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'pulls',
                    pullRequestNumber,
                    'comments',
                    parseGiteaThreadId(threadId).commentId,
                    'replies',
                ],
            }),
            body: {
                body,
            },
            responseShape: giteaReviewCommentShape,
        });

        return mapGiteaThreadComment({
            comment,
            reactions: [],
        });
    }

    /** Needs a server that has the resolve routes. */
    protected override async implementSetThreadResolved({
        threadId,
        isResolved,
    }: Readonly<SetThreadResolvedParams>) {
        await this.rest({
            method: HttpMethod.Post,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'pulls',
                    'comments',
                    parseGiteaThreadId(threadId).commentId,
                    isResolved ? 'resolve' : 'unresolve',
                ],
            }),
            responseShape: unknownShape(),
        });
    }

    protected override async implementSetReaction({
        commentId,
        reaction,
        hasReacted,
    }: Readonly<SetReactionParams>) {
        await this.rest({
            method: hasReacted ? HttpMethod.Post : HttpMethod.Delete,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'issues',
                    'comments',
                    commentId,
                    'reactions',
                ],
            }),
            body: {
                content: giteaReactionContents[reaction],
            },
            responseShape: unknownShape(),
        });
    }

    /**
     * `isAutoMerge` asks the server to merge once checks pass. Gitea merges right away instead when
     * nothing is pending, so the pull request is read back to tell which happened.
     */
    protected override async implementMergePullRequest({
        pullRequestNumber,
        method,
        commitTitle,
        commitMessage,
        expectedHeadSha,
        isBranchDeletedAfter,
        isAutoMerge,
    }: Readonly<MergePullRequestParams>) {
        try {
            await this.postMerge({
                pullRequestNumber,
                /**
                 * Forgejo only reads these capitalized keys. Gitea reads them too, alongside its
                 * newer snake case ones.
                 */
                body: {
                    Do: giteaMergeStyles[method],
                    MergeTitleField: commitTitle,
                    MergeMessageField: commitMessage,
                    head_commit_id: expectedHeadSha,
                    delete_branch_after_merge: isBranchDeletedAfter,
                    merge_when_checks_succeed: isAutoMerge,
                },
                retriesLeft: maxMergeRetries,
            });
        } catch (error) {
            if (!(error instanceof ForgeHttpError)) {
                throw error;
            }

            /** Gitea answers 404 for a closed pull request. */
            const isClosed =
                isNotFound(error) &&
                (
                    await undefinedIfNotFound(
                        this.fetchPullRequest(this.requireRepo(), pullRequestNumber),
                    )
                )?.state === GiteaIssueState.Closed;
            const reason = isClosed ? "it's closed" : mergeBlockedReasons[error.status];

            if (!reason) {
                throw error;
            }

            throw createMergeBlockedError({
                pullRequestNumber,
                reason,
                /** The 404's message only says the route wasn't found. */
                responseBody: isClosed ? undefined : error.responseBody,
            });
        }

        return {
            isMerged:
                !isAutoMerge ||
                (await this.fetchPullRequest(this.requireRepo(), pullRequestNumber)).merged,
        };
    }

    /**
     * Retries a 405 saying to try again later, which Gitea and Forgejo answer for a merge sent
     * right after the pull request was created, while they still compute whether it can merge. Any
     * other error is thrown at once. It's recursive, so its return type can't be inferred.
     */
    protected async postMerge({
        pullRequestNumber,
        body,
        retriesLeft,
    }: Readonly<{
        pullRequestNumber: number;
        body: Readonly<
            {
                Do: string;
            } & PartialWithUndefined<{
                MergeTitleField: string;
                MergeMessageField: string;
                head_commit_id: string;
                delete_branch_after_merge: boolean;
                merge_when_checks_succeed: boolean;
            }>
        >;
        retriesLeft: number;
    }>): Promise<void> {
        try {
            await this.rest({
                method: HttpMethod.Post,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'pulls',
                        pullRequestNumber,
                        'merge',
                    ],
                }),
                body,
                responseShape: unknownShape(),
            });
        } catch (error) {
            if (
                retriesLeft > 0 &&
                hasHttpStatus(error, HttpStatus.MethodNotAllowed) &&
                /try again later/i.test(readErrorMessage(error.responseBody) || '')
            ) {
                await wait(this.mergeRetryDelay);
                await this.postMerge({
                    pullRequestNumber,
                    body,
                    retriesLeft: retriesLeft - 1,
                });
                return;
            }
            throw error;
        }
    }

    /**
     * Gitea can only look up a merged pull request by the commit it merged as, such as its merge or
     * squash commit, so a commit from inside a merged pull request isn't found. Open pull requests
     * only match on their head commit.
     */
    public override async findPullRequestForCommit({
        commitSha,
    }: Readonly<FindPullRequestForCommitParams>) {
        const mergedPullRequest = await undefinedIfNotFound(
            this.rest({
                method: HttpMethod.Get,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'commits',
                        commitSha,
                        'pull',
                    ],
                }),
                responseShape: giteaPullRequestShape,
                isRetryable: true,
            }),
        );

        if (mergedPullRequest) {
            return mapGiteaPullRequest(mergedPullRequest, this.host);
        }

        const {items} = await this.listPullRequests({
            state: PullRequestState.Open,
        });
        return items.find((pullRequest) => pullRequest.headSha === commitSha);
    }

    public override async getReleaseByTag({tagName}: Readonly<GetReleaseByTagParams>) {
        const release = await undefinedIfNotFound(
            this.rest({
                method: HttpMethod.Get,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'releases',
                        'tags',
                        tagName,
                    ],
                }),
                responseShape: giteaReleaseShape,
                isRetryable: true,
            }),
        );
        return release && mapGiteaRelease(release);
    }

    protected override async implementCreateRelease({
        tagName,
        targetCommitish,
        name,
        body,
        isDraft,
        isPrerelease,
    }: Readonly<CreateReleaseParams>) {
        return mapGiteaRelease(
            await this.rest({
                method: HttpMethod.Post,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: ['releases'],
                }),
                body: {
                    tag_name: tagName,
                    target_commitish: targetCommitish,
                    name: name || tagName,
                    body,
                    draft: isDraft,
                    prerelease: isPrerelease,
                },
                responseShape: giteaReleaseShape,
            }),
        );
    }

    protected override async implementUpdateRelease({
        releaseId,
        name,
        body,
        isDraft,
        isPrerelease,
    }: Readonly<UpdateReleaseParams>) {
        return mapGiteaRelease(
            await this.rest({
                method: HttpMethod.Patch,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'releases',
                        releaseId,
                    ],
                }),
                body: {
                    name,
                    body,
                    draft: isDraft,
                    prerelease: isPrerelease,
                },
                responseShape: giteaReleaseShape,
            }),
        );
    }

    protected override async implementUploadReleaseAsset({
        releaseId,
        name,
        contents,
        contentType = 'application/octet-stream',
    }: Readonly<UploadReleaseAssetParams>) {
        const form = new FormData();
        form.append(
            'attachment',
            new Blob(
                [
                    contents,
                ],
                {
                    type: contentType,
                },
            ),
            name,
        );

        return mapGiteaReleaseAsset(
            await this.rest({
                method: HttpMethod.Post,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'releases',
                        releaseId,
                        'assets',
                    ],
                }),
                search: {
                    name,
                },
                rawBody: {
                    contents: form,
                },
                responseShape: giteaReleaseAssetShape,
            }),
        );
    }

    /**
     * Gitea only filters runs by branch, not by workflow, so `workflow` is matched client-side
     * against each run's file name.
     */
    protected override async implementListCiRuns({
        workflow,
        branch,
        maxCount = Infinity,
    }: Readonly<ListCiRunsParams>) {
        return await this.collectRestPages({
            maxCount,
            fetchRawPage: async (pageSearch) => {
                const {headers, body} = await this.request({
                    method: HttpMethod.Get,
                    paths: repoPaths({
                        repo: this.requireRepo(),
                        paths: [
                            'actions',
                            'runs',
                        ],
                    }),
                    search: {
                        ...pageSearch,
                        branch,
                    },
                    responseShape: giteaCiRunPageShape,
                    isRetryable: true,
                });

                return {
                    headers,
                    body: body.workflow_runs || [],
                };
            },
            isWanted: workflow
                ? (run) => extractWorkflowFileName(run.path) === workflow
                : undefined,
            mapItems(runs) {
                return runs.map(mapGiteaCiRun);
            },
        });
    }

    protected override async implementListCiJobs({ciRunId}: Readonly<CiRunIdParams>) {
        const {items} = await this.collectRestPages({
            maxCount: Infinity,
            fetchRawPage: async (pageSearch) => {
                const {headers, body} = await this.request({
                    method: HttpMethod.Get,
                    paths: repoPaths({
                        repo: this.requireRepo(),
                        paths: [
                            'actions',
                            'runs',
                            ciRunId,
                            'jobs',
                        ],
                    }),
                    search: pageSearch,
                    responseShape: giteaCiJobPageShape,
                    isRetryable: true,
                });

                return {
                    headers,
                    body: body.jobs || [],
                };
            },
            mapItems(jobs) {
                return jobs.map(mapGiteaCiJob);
            },
        });

        return items;
    }

    protected override async implementDeleteCiRun({ciRunId}: Readonly<CiRunIdParams>) {
        await this.rest({
            method: HttpMethod.Delete,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'actions',
                    'runs',
                    ciRunId,
                ],
            }),
            responseShape: unknownShape(),
        });
    }

    protected override async implementRerunFailedJobs({ciRunId}: Readonly<CiRunIdParams>) {
        await this.rest({
            method: HttpMethod.Post,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'actions',
                    'runs',
                    ciRunId,
                    'rerun-failed-jobs',
                ],
            }),
            responseShape: unknownShape(),
        });
    }

    protected override async implementGetJobLog({jobId}: Readonly<GetJobLogParams>) {
        const {bytes} = await this.requestBytes({
            method: HttpMethod.Get,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'actions',
                    'jobs',
                    jobId,
                    'logs',
                ],
            }),
            isRetryable: true,
        });

        return new TextDecoder().decode(bytes);
    }

    protected override createRestHeaders(token: string) {
        return {
            Authorization: `token ${token}`,
        };
    }

    /**
     * Pages through a list endpoint with `page` and `limit`. `X-Total-Count` decides whether
     * there's another page, since some endpoints return short pages: the reviews list hides other
     * users' pending reviews. Without `mapItems`, the raw items are returned.
     */
    protected collectRestPages<RawItem>(
        params: Readonly<GiteaRestPagesParams<RawItem> & {mapItems?: undefined}>,
    ): Promise<{items: RawItem[]; isTruncated: boolean}>;
    protected collectRestPages<RawItem, Item>(
        params: Readonly<
            GiteaRestPagesParams<RawItem> & {
                /** Maps the items that `isWanted` kept, one output per input. */
                mapItems: (rawItems: RawItem[]) => MaybePromise<Item[]>;
            }
        >,
    ): Promise<{items: Item[]; isTruncated: boolean}>;
    protected async collectRestPages<RawItem, Item>({
        maxCount,
        fetchRawPage,
        mapItems,
        isWanted,
        isLastPage,
    }: Readonly<
        GiteaRestPagesParams<RawItem> &
            PartialWithUndefined<{
                mapItems: (rawItems: RawItem[]) => MaybePromise<Item[]>;
            }>
    >) {
        return await collectPages<
            RawItem | Item,
            Readonly<{page: number; limit: number; seenCount: number}>
        >({
            maxCount,
            async fetchPage(cursor, {neededCount}) {
                const page = cursor?.page ?? 1;
                /**
                 * `page` counts in units of `limit`, so the first page's size is kept for every
                 * later page. A filtered list can't know how many it needs, so it takes full
                 * pages.
                 */
                const limit =
                    cursor?.limit ?? (isWanted ? pageSize : Math.min(pageSize, neededCount));
                const {headers, body} = await fetchRawPage({
                    page,
                    limit,
                });
                const wantedItems = isWanted ? body.filter(isWanted) : body;
                const seenCount = (cursor?.seenCount ?? 0) + body.length;
                /**
                 * A missing header leaves `totalCount` undefined, so a full page means there's
                 * more.
                 */
                const totalCount = toMaybeNumber(headers.get('x-total-count') || undefined);
                const hasMore =
                    !!body.length &&
                    (totalCount == undefined ? body.length >= limit : seenCount < totalCount) &&
                    !isLastPage?.(body);

                return {
                    items: mapItems ? await mapItems(wantedItems) : wantedItems,
                    nextCursor: hasMore
                        ? {
                              page: page + 1,
                              limit,
                              seenCount,
                          }
                        : undefined,
                };
            },
        });
    }

    /**
     * Runs one issue search per entry in `filterSets` and merges the results, newest first unless
     * `sort` says otherwise. Gitea's search only sorts newest first, so other sorts, and more than
     * one search, fetch every match.
     */
    protected async searchIssues({
        filterSets,
        owner,
        state,
        createdAfter,
        sort,
        maxCount,
    }: Readonly<
        {
            filterSets: ReadonlyArray<
                Readonly<PartialWithUndefined<Record<GiteaInvolvementFilter, boolean>>>
            >;
            owner: string | undefined;
            sort: PullRequestSort;
            maxCount: number;
        } & Pick<SearchPullRequestsParams, 'state' | 'createdAfter'>
    >) {
        const canStopEarly = filterSets.length === 1 && sort === PullRequestSort.CreatedDescending;

        const searches = await Promise.all(
            filterSets.map(async (filters) => {
                return await this.collectRestPages({
                    maxCount: canStopEarly ? maxCount : Infinity,
                    fetchRawPage: async (pageSearch) => {
                        return await this.request({
                            method: HttpMethod.Get,
                            paths: [
                                'repos',
                                'issues',
                                'search',
                            ],
                            search: {
                                type: 'pulls',
                                state: toGiteaStateFilter(state),
                                /** Filters by update time, so `isCreatedAfter` narrows it. */
                                since: createdAfter ? toUtcIsoString(createdAfter) : undefined,
                                owner,
                                ...filters,
                                ...pageSearch,
                            },
                            responseShape: searchedIssuePageShape,
                            isRetryable: true,
                        });
                    },
                    isWanted(issue) {
                        return (
                            isCreatedAfter(issue, createdAfter) &&
                            (!state || mergedStateFilters[state](!!issue.pull_request?.merged))
                        );
                    },
                    /** Results are newest first, so the rest are older too. */
                    isLastPage(issues) {
                        const oldestIssue = issues.at(-1);
                        return !!oldestIssue && !isCreatedAfter(oldestIssue, createdAfter);
                    },
                });
            }),
        );

        const uniqueIssues = removeDuplicates(
            searches.flatMap((search) => search.items),
            (issue) => `${issue.repository.owner}/${issue.repository.name}#${issue.number}`,
        );
        const sortedIssues = canStopEarly
            ? uniqueIssues
            : sortGiteaSearchedIssues(uniqueIssues, sort);

        return {
            items: sortedIssues.slice(0, maxCount),
            isTruncated:
                searches.some((search) => search.isTruncated) || sortedIssues.length > maxCount,
        };
    }

    /** The raw pull request, which throws a {@link ForgeHttpError} if it's missing. */
    protected async fetchPullRequest(repo: Readonly<RepoRef>, pullRequestNumber: number) {
        return await this.rest({
            method: HttpMethod.Get,
            paths: repoPaths({
                repo,
                paths: [
                    'pulls',
                    pullRequestNumber,
                ],
            }),
            responseShape: giteaPullRequestDetailsShape,
            isRetryable: true,
        });
    }

    /**
     * Mirrors Gitea's own check: the pull request's author or anyone who can write to it, unless
     * the repo is archived. Official reviewers can too, but the API doesn't say who they are.
     */
    protected async canToggleResolved(
        pullRequest: Readonly<typeof giteaPullRequestDetailsShape.runtimeType>,
        viewerUsername: string,
    ) {
        return (
            (await this.getCapabilities())[ForgeCapability.SetThreadResolved] &&
            !pullRequest.base.repo.archived &&
            (pullRequest.user?.login === viewerUsername || pullRequest.base.repo.permissions.push)
        );
    }

    /** Every file comment in the reviews the current user can see. */
    protected async collectReviewComments(pullRequestNumber: number, viewerUsername: string) {
        const reviews = (
            await this.collectRawReviews(this.requireRepo(), pullRequestNumber)
        ).filter((review) => isVisibleGiteaReview(review, viewerUsername));
        const reviewComments = await mapConcurrently({
            maxConcurrent: maxConcurrentRequests,
            items: reviews.filter((review) => review.comments_count),
            map: async (review) => {
                return await this.fetchReviewComments(pullRequestNumber, String(review.id));
            },
        });

        return reviewComments.flat();
    }

    /**
     * Works for both conversation comments and review comments, which Gitea stores together. Gitea
     * only lists reactions one comment at a time, so this sends one request per comment.
     */
    protected async fetchReactionsByCommentId(
        commentIds: ReadonlyArray<number>,
        viewerUsername: string,
    ) {
        return new Map(
            await mapConcurrently({
                maxConcurrent: maxConcurrentRequests,
                items: commentIds,
                map: async (commentId) => {
                    const reactions = await this.rest({
                        method: HttpMethod.Get,
                        paths: repoPaths({
                            repo: this.requireRepo(),
                            paths: [
                                'issues',
                                'comments',
                                commentId,
                                'reactions',
                            ],
                        }),
                        responseShape: reactionListShape,
                        isRetryable: true,
                    });
                    return [
                        commentId,
                        mapGiteaReactions(reactions || [], viewerUsername),
                    ] as const;
                },
            }),
        );
    }

    /** Adds the selected includes to each raw pull request, all at once within the call's limit. */
    protected async addIncludes({
        rawPullRequests,
        isSinglePullRequest,
        include,
        ignoredCheckNames,
        callContext,
    }: Readonly<{
        rawPullRequests: ReadonlyArray<Readonly<GiteaPullRequestDetails>>;
        /** Whether each pull request came from a single pull request GET, not the list. */
        isSinglePullRequest: boolean;
        include: Readonly<PullRequestIncludeSelection> | undefined;
        ignoredCheckNames: ReadonlyArray<string> | undefined;
        callContext: GiteaIncludeCallContext;
    }>) {
        const selectedIncludes = getObjectTypedKeys(giteaIncludeBuilders).filter((selected) => {
            return include?.[selected];
        });

        return await Promise.all(
            rawPullRequests.map(async (rawPullRequest) => {
                const sources = this.createIncludeSources({
                    rawPullRequest,
                    isSinglePullRequest,
                    ignoredCheckNames,
                    callContext,
                });
                const fields = await Promise.all(
                    selectedIncludes.map(async (selected) => {
                        return await giteaIncludeBuilders[selected](sources);
                    }),
                );

                return fields.reduce<PullRequestWithAnyIncludes>(
                    (pullRequest, field) => {
                        return {
                            ...pullRequest,
                            ...field,
                        };
                    },
                    mapGiteaPullRequest(rawPullRequest, this.host),
                );
            }),
        );
    }

    /** Starts the state that one list or search call's includes share. */
    protected createIncludeCallContext(): GiteaIncludeCallContext {
        const limit = createConcurrencyLimiter(maxConcurrentRequests);
        const branchRulesByKey = new Map<string, Promise<GiteaBranchRules | undefined>>();

        return {
            limit,
            getViewerUsername: cacheCall(async () => {
                return await limit(async () => (await this.getCurrentUser()).username);
            }),
            getViewerTeamIds: cacheCall(async () => {
                return await limit(async () => await this.fetchViewerTeamIds());
            }),
            getBranchRules: async ({repo, branchName, canReadProtection}) => {
                const key = [
                    repo.owner,
                    repo.name,
                    branchName,
                ].join('\n');
                const branchRules =
                    branchRulesByKey.get(key) ||
                    this.fetchBranchRules({
                        repo,
                        branchName,
                        canReadProtection,
                        limit,
                    });

                branchRulesByKey.set(key, branchRules);
                return await branchRules;
            },
        };
    }

    /**
     * The fetchers that one pull request's includes read from. Each request goes through the call's
     * limit and is sent at most once.
     */
    protected createIncludeSources({
        rawPullRequest,
        isSinglePullRequest,
        ignoredCheckNames,
        callContext,
    }: Readonly<{
        rawPullRequest: Readonly<GiteaPullRequestDetails>;
        isSinglePullRequest: boolean;
        ignoredCheckNames: ReadonlyArray<string> | undefined;
        callContext: GiteaIncludeCallContext;
    }>): GiteaIncludeSources {
        const repo = {
            host: this.host,
            owner: rawPullRequest.base.repo.owner.login,
            name: rawPullRequest.base.repo.name,
        };
        const getReviews = cacheCall(async () => {
            return await callContext.limit(async () => {
                return await this.collectRawReviews(repo, rawPullRequest.number);
            });
        });

        return {
            pullRequest: rawPullRequest,
            ignoredCheckNames,
            isThreadPerReview: this.isThreadPerReview,
            getViewerUsername: callContext.getViewerUsername,
            getStatuses: cacheCall(async () => {
                return await callContext.limit(async () => {
                    return await this.fetchStatuses(repo, rawPullRequest.head.sha);
                });
            }),
            async getBranchRules() {
                return await callContext.getBranchRules({
                    repo,
                    branchName: rawPullRequest.base.ref,
                    canReadProtection: rawPullRequest.base.repo.permissions.admin,
                });
            },
            getReviews,
            getReviewComments: cacheCall(async () => {
                const [
                    reviews,
                    viewerUsername,
                ] = await Promise.all([
                    getReviews(),
                    callContext.getViewerUsername(),
                ]);
                const commentsPerReview = await Promise.all(
                    reviews
                        .filter((review) => {
                            return (
                                review.comments_count &&
                                isVisibleGiteaReview(review, viewerUsername)
                            );
                        })
                        .map(async (review) => {
                            return await callContext.limit(async () => {
                                return await this.fetchReviewComments(
                                    rawPullRequest.number,
                                    String(review.id),
                                    repo,
                                );
                            });
                        }),
                );

                return commentsPerReview.flat();
            }),
            getViewerTeamIds: callContext.getViewerTeamIds,
            getDiffStats: async () => {
                /** Gitea's pull request list leaves out the diff stats that a single GET has. */
                return mapGiteaDiffStats(
                    rawPullRequest.additions == undefined && !isSinglePullRequest
                        ? await callContext.limit(async () => {
                              return await this.fetchPullRequest(repo, rawPullRequest.number);
                          })
                        : rawPullRequest,
                );
            },
            getCommitCount: async () => {
                return await callContext.limit(async () => {
                    return await this.fetchCommitCount(repo, rawPullRequest.number);
                });
            },
            getAuthorRole: async (username) => {
                return (
                    await callContext.limit(async () => {
                        return await this.fetchAuthorRoles({
                            usernames: [
                                username,
                            ],
                            repo,
                        });
                    })
                )[username];
            },
            getTimeline: cacheCall(async () => {
                return await callContext.limit(async () => {
                    return await this.collectTimeline(repo, rawPullRequest.number);
                });
            }),
        };
    }

    /**
     * The base branch and, when the current user is an admin of its repo, the protection rule that
     * applies to it. Each request goes through `limit` on its own.
     */
    protected async fetchBranchRules({
        repo,
        branchName,
        canReadProtection,
        limit,
    }: Readonly<{
        repo: Readonly<RepoRef>;
        branchName: string;
        canReadProtection: boolean;
        limit: GiteaIncludeCallContext['limit'];
    }>): Promise<GiteaBranchRules | undefined> {
        const branch = await limit(async () => {
            return await undefinedIfNotFound(
                this.rest({
                    method: HttpMethod.Get,
                    paths: repoPaths({
                        repo,
                        paths: [
                            'branches',
                            branchName,
                        ],
                    }),
                    responseShape: giteaBranchShape,
                    isRetryable: true,
                }),
            );
        });

        if (!branch) {
            return undefined;
        }

        const protectionName = branch.protected && branch.effective_branch_protection_name;

        return {
            branch,
            protection:
                protectionName && canReadProtection
                    ? await limit(async () => {
                          return await undefinedIfNotFound(
                              this.rest({
                                  method: HttpMethod.Get,
                                  paths: repoPaths({
                                      repo,
                                      paths: [
                                          'branch_protections',
                                          protectionName,
                                      ],
                                  }),
                                  responseShape: giteaBranchProtectionShape,
                                  isRetryable: true,
                              }),
                          );
                      })
                    : undefined,
        };
    }

    /**
     * `undefined` when the server doesn't send `X-Total-Count`, or can't read the pull request's
     * commits after a branch was deleted: Gitea and Forgejo answer 500 for a pull request closed
     * without merging after its head branch was deleted, and Gitea answers 404 once its base branch
     * is deleted. Not retried, since both are permanent.
     */
    protected async fetchCommitCount(repo: Readonly<RepoRef>, pullRequestNumber: number) {
        try {
            const {headers} = await this.request({
                method: HttpMethod.Get,
                paths: repoPaths({
                    repo,
                    paths: [
                        'pulls',
                        pullRequestNumber,
                        'commits',
                    ],
                }),
                search: {
                    limit: 1,
                    files: false,
                    verification: false,
                },
                responseShape: unknownShape(),
            });

            return toMaybeNumber(headers.get('x-total-count') || undefined);
        } catch (error) {
            if (hasHttpStatus(error, HttpStatus.InternalServerError) || isNotFound(error)) {
                return undefined;
            }
            throw error;
        }
    }

    /**
     * Every timeline event on an issue or pull request. Pages until an empty one, since Gitea drops
     * file comments from each page after paging it and sets `X-Total-Count` to what's left, so
     * neither a short page nor the header says whether there's another.
     */
    protected async collectTimeline(repo: Readonly<RepoRef>, issueNumber: number) {
        const {items} = await collectPages({
            fetchPage: async (page: number | undefined) => {
                const currentPage = page ?? 1;
                const events = await this.rest({
                    method: HttpMethod.Get,
                    paths: repoPaths({
                        repo,
                        paths: [
                            'issues',
                            issueNumber,
                            'timeline',
                        ],
                    }),
                    search: {
                        page: currentPage,
                        limit: pageSize,
                    },
                    responseShape: timelinePageShape,
                    isRetryable: true,
                });

                return {
                    items: events || [],
                    nextCursor: events?.length ? currentPage + 1 : undefined,
                };
            },
        });

        return items;
    }

    /**
     * The role of each user in `repo`, from the cache or else one to two requests per user: the
     * repo owner is `Owner` without a request, an organization member is `Member`, and a user added
     * to the repo directly is `Collaborator`. A user the current user isn't allowed to look up has
     * no role. A member can only be found when the current user belongs to the organization too,
     * since Gitea only reveals members to the organization's own members (and public ones to
     * anyone).
     */
    protected async fetchAuthorRoles({
        usernames,
        repo = this.requireRepo(),
    }: Readonly<{
        usernames: ReadonlyArray<string>;
        repo?: Readonly<RepoRef>;
    }>) {
        return await this.authorRoleCache.getRoles({
            repo,
            usernames,
            fetchRole: async (username) => {
                if (username.toLowerCase() === repo.owner.toLowerCase()) {
                    return AuthorRole.Owner;
                }

                try {
                    if (
                        await this.hasNoContentAnswer([
                            'orgs',
                            repo.owner,
                            'members',
                            username,
                        ])
                    ) {
                        return AuthorRole.Member;
                    }
                    return (await this.hasNoContentAnswer(
                        repoPaths({
                            repo,
                            paths: [
                                'collaborators',
                                username,
                            ],
                        }),
                    ))
                        ? AuthorRole.Collaborator
                        : AuthorRole.None;
                } catch (error) {
                    if (hasHttpStatus(error, HttpStatus.Forbidden)) {
                        return undefined;
                    }
                    throw error;
                }
            },
        });
    }

    /**
     * Whether a membership route answers 204 instead of 404. Reads the whole response, because a
     * 204 has no body for `rest` to return.
     */
    protected async hasNoContentAnswer(paths: ReadonlyArray<string | number>) {
        const response = await undefinedIfNotFound(
            this.request({
                method: HttpMethod.Get,
                paths,
                responseShape: unknownShape(),
                isRetryable: true,
            }),
        );

        return response?.status === HttpStatus.NoContent;
    }

    /** The role of a review's author, which `listReviewComments` gives each of its comments. */
    protected async fetchReviewAuthorRole(params: Readonly<GetReviewParams>) {
        const username = (await this.fetchReview(params)).user?.login;

        return username
            ? (
                  await this.fetchAuthorRoles({
                      usernames: [username],
                  })
              )[username]
            : undefined;
    }

    /** Sets `authorRole` on each item whose `author` has one, when `isSelected`. */
    protected async addAuthorRoles<
        const Item extends Readonly<{author?: Readonly<ForgeUser> | undefined}>,
    >({
        items,
        isSelected,
    }: Readonly<{
        items: ReadonlyArray<Item>;
        isSelected: boolean | undefined;
    }>) {
        const roles = isSelected
            ? await this.fetchAuthorRoles({
                  usernames: items.flatMap((item) => (item.author ? [item.author.username] : [])),
              })
            : {};

        return items.map((item) => {
            return addAuthorRole({
                item,
                roles,
            });
        });
    }

    /** Sets `authorRole` on every comment in `threads`, when `isSelected`. */
    protected async addThreadAuthorRoles<
        const Thread extends Readonly<{
            comments: ReadonlyArray<Readonly<{author?: Readonly<ForgeUser> | undefined}>>;
        }>,
    >({
        threads,
        isSelected,
    }: Readonly<{
        threads: ReadonlyArray<Thread>;
        isSelected: boolean | undefined;
    }>) {
        const roles = isSelected
            ? await this.fetchAuthorRoles({
                  usernames: threads.flatMap((thread) => {
                      return thread.comments.flatMap((comment) => {
                          return comment.author ? [comment.author.username] : [];
                      });
                  }),
              })
            : {};

        return threads.map((thread) => {
            return {
                ...thread,
                comments: thread.comments.map((comment) => {
                    return {
                        ...comment,
                        authorRole: comment.author && roles[comment.author.username],
                    };
                }),
            };
        });
    }

    /** The ids of every team the current user is in. */
    protected async fetchViewerTeamIds() {
        const {items} = await this.collectRestPages({
            maxCount: Infinity,
            fetchRawPage: async (pageSearch) => {
                return await this.request({
                    method: HttpMethod.Get,
                    paths: [
                        'user',
                        'teams',
                    ],
                    search: pageSearch,
                    responseShape: teamPageShape,
                    isRetryable: true,
                });
            },
        });

        return items.map((team) => team.id);
    }

    /** The raw statuses on a commit. */
    protected async fetchStatuses(repo: Readonly<RepoRef>, commitSha: string) {
        /** Gitea sends an empty head sha when it can't resolve a pull request's head ref. */
        if (!commitSha) {
            return [];
        }

        const {items} = await this.collectRestPages({
            maxCount: Infinity,
            fetchRawPage: async (pageSearch) => {
                const {headers, body} = await this.request({
                    method: HttpMethod.Get,
                    paths: repoPaths({
                        repo,
                        paths: [
                            'commits',
                            commitSha,
                            'status',
                        ],
                    }),
                    search: pageSearch,
                    responseShape: giteaCombinedStatusShape,
                    isRetryable: true,
                });

                return {
                    headers,
                    body: body.statuses || [],
                };
            },
        });
        return items;
    }

    /**
     * Servers without a route for adding assignees only have one for replacing them all, so this
     * reads the current ones first. An assignee someone else adds in between is dropped.
     */
    protected async addAssigneesByReplacing({
        pullRequestNumber,
        usernames,
    }: Readonly<AddAssigneesParams>) {
        const issuePaths = repoPaths({
            repo: this.requireRepo(),
            paths: [
                'issues',
                pullRequestNumber,
            ],
        });
        const issue = await this.rest({
            method: HttpMethod.Get,
            paths: issuePaths,
            responseShape: issueAssigneesShape,
            isRetryable: true,
        });

        await this.rest({
            method: HttpMethod.Patch,
            paths: issuePaths,
            body: {
                assignees: removeDuplicates([
                    ...(issue.assignees || []).map((user) => user.login),
                    ...usernames,
                ]),
            },
            responseShape: unknownShape(),
        });
    }

    /**
     * The pull request list's search params for branch filters, which `listPullRequests` also
     * checks itself. Gitea can only filter by the base branch.
     */
    protected createBranchFilterSearch({
        baseBranch,
    }: Readonly<Pick<ListPullRequestsParams, 'baseBranch' | 'headBranch'>>): Record<
        string,
        string | undefined
    > {
        return {
            base_branch: baseBranch,
        };
    }

    /** Gitea returns every issue comment at once: this endpoint has no paging. */
    protected async fetchIssueComments(pullRequestNumber: number) {
        return await this.rest({
            method: HttpMethod.Get,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'issues',
                    pullRequestNumber,
                    'comments',
                ],
            }),
            responseShape: issueCommentListShape,
            isRetryable: true,
        });
    }

    /** Every review on a pull request, including Gitea's review request rows. */
    protected async collectRawReviews(repo: Readonly<RepoRef>, pullRequestNumber: number) {
        const {items} = await this.collectRestPages({
            maxCount: Infinity,
            fetchRawPage: async (pageSearch) => {
                return await this.request({
                    method: HttpMethod.Get,
                    paths: repoPaths({
                        repo,
                        paths: [
                            'pulls',
                            pullRequestNumber,
                            'reviews',
                        ],
                    }),
                    search: pageSearch,
                    responseShape: reviewPageShape,
                    isRetryable: true,
                });
            },
        });
        return items;
    }

    /** The raw review, which throws a {@link ForgeHttpError} if it's missing. */
    protected async fetchReview({pullRequestNumber, reviewId}: Readonly<GetReviewParams>) {
        return await this.rest({
            method: HttpMethod.Get,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'pulls',
                    pullRequestNumber,
                    'reviews',
                    reviewId,
                ],
            }),
            responseShape: giteaReviewShape,
            isRetryable: true,
        });
    }

    /**
     * Gitea returns every comment in a review at once: this endpoint has no paging. They're sorted
     * here since the server's order varies, which would change which ones `maxCount` keeps.
     */
    protected async fetchReviewComments(
        pullRequestNumber: number,
        reviewId: string,
        repo: Readonly<RepoRef> = this.requireRepo(),
    ) {
        const comments = await this.rest({
            method: HttpMethod.Get,
            paths: repoPaths({
                repo,
                paths: [
                    'pulls',
                    pullRequestNumber,
                    'reviews',
                    reviewId,
                    'comments',
                ],
            }),
            responseShape: reviewCommentListShape,
            isRetryable: true,
        });

        return sortGiteaReviewComments({
            items: comments,
            toComment(comment) {
                return comment;
            },
        });
    }

    /** Never retried, since a retry could create a second review. */
    protected async postReview({
        pullRequestNumber,
        body,
    }: Readonly<{
        pullRequestNumber: number;
        body: Readonly<
            {
                event: GiteaReviewState;
            } & PartialWithUndefined<{
                body: string;
                commit_id: string;
                comments: ReadonlyArray<Readonly<NewReviewComment>>;
            }>
        >;
    }>) {
        return await this.rest({
            method: HttpMethod.Post,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'pulls',
                    pullRequestNumber,
                    'reviews',
                ],
            }),
            body: {
                ...body,
                comments: body.comments?.map(createReviewCommentInput),
            },
            responseShape: giteaReviewShape,
        });
    }
}

/**
 * {@link GitForge} for Gitea, such as gitea.com or a self-hosted server.
 *
 * Gitea's API doesn't cover everything GitHub's does:
 *
 * - `markFilesViewed` isn't supported.
 * - Checks never report `isRequired`, and review requests never report `isCodeOwner`.
 * - Review threads never report `isOutdated`.
 * - `searchPullRequests` reports no `rateLimit`, and any sort other than newest first, or
 *   `isInvolved`, fetches every match before sorting.
 * - `isInvolved` doesn't match pull requests the current user only commented on, since Gitea's search
 *   has no filter for that.
 * - Gitea's search has no way to filter by draft, assignee count, repo, archived repos, direct review
 *   requests, or any negation. `searchPullRequests` applies those client-side after fetching each
 *   pull request, so it lists and fetches more results than `maxCount` until enough pass, and stops
 *   after a limited number of pages of matches, setting `isTruncated`. `repos` narrows the search
 *   to one owner when they all share it.
 * - Most branch protection settings are readable only by repo admins, so for anyone else
 *   `mergeStatus.canMerge` is `undefined` on a protected base branch and `blockers` may miss rules.
 *   It's also `undefined` when the rule protects files, requires signed commits, or requires code
 *   owner reviews, which the API doesn't report on.
 * - Drafts are marked by a title prefix, so `markedReadyAt` is when a title change last removed it,
 *   and it assumes the server's default prefixes. It pages through the whole timeline.
 *
 * @category Main
 */
export class GiteaForge extends GiteaBaseForge {
    constructor(params: Readonly<GitForgeParams>) {
        super(params, ForgeType.Gitea);
    }
}
