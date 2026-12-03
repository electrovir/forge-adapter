// cspell:words commitish

import {
    type MaybePromise,
    type PartialWithUndefined,
    type ReadonlyDeep,
    type RequireExactlyOne,
} from '@augment-vir/common';
import {fullDateShape, type AnyDuration} from 'date-vir';
import {
    classShape,
    defineShape,
    enumShape,
    intersectShape,
    nonEmptyStringShape,
    optionalShape,
    unionShape,
} from 'object-shape-tester';
import {AuthType, type AnyForgeAuth} from '../auth/auth.js';
import {type AuthorRoleFields} from '../data/author-role.js';
import {type ChangedFile} from '../data/changed-file.js';
import {type CiJob, type CiRun} from '../data/ci.js';
import {decodeFileContents, type FileContents} from '../data/file-contents.js';
import {ForgeCapability} from '../data/forge-capability.js';
import {defaultForgeHosts, ForgeType, type ForgeTerms} from '../data/forge-type.js';
import {type ForgeUser} from '../data/forge-user.js';
import {maxCountShape, positiveIntegerShape} from '../data/integer-shapes.js';
import {type IssueComment} from '../data/issue-comment.js';
import {
    authorRoleSelectionShape,
    ItemInclude,
    itemIncludeSelectionShape,
    selectAuthorRole,
    selectCommentFields,
    selectThreadFields,
    type AuthorRoleSelection,
    type IncludedIssueComment,
    type IncludedReview,
    type IncludedReviewComment,
    type IncludedReviewThread,
    type ItemIncludeSelection,
    type ItemWithAnyIncludes,
    type ReviewThreadWithAnyIncludes,
    type WithItemIncludeSelection,
} from '../data/item-include.js';
import {MergeMethod} from '../data/merge-method.js';
import {
    type PullRequestDetails,
    type PullRequestDetailsWithAnyIncludes,
} from '../data/pull-request-details.js';
import {
    pullRequestIncludeSelectionShape,
    selectIncludedFields,
    type PullRequestInclude,
    type PullRequestIncludeSelection,
    type PullRequestWithAnyIncludes,
} from '../data/pull-request-include.js';
import {PullRequestSort, PullRequestState, type PullRequest} from '../data/pull-request.js';
import {type RateLimit} from '../data/rate-limit.js';
import {Reaction} from '../data/reaction.js';
import {type ReleaseAsset} from '../data/release-asset.js';
import {type Release} from '../data/release.js';
import {repoRefShape, type RepoRef} from '../data/repo-ref.js';
import {type Repo} from '../data/repo.js';
import {type PullRequestComment, type ReviewThread} from '../data/review-thread.js';
import {
    newReviewCommentShape,
    pickLatestVerdicts,
    ReviewState,
    ReviewVerdict,
    type Review,
    type ReviewComment,
} from '../data/review.js';
import {ForgeAuthError} from '../errors/forge-auth.error.js';
import {RepoRequiredError} from '../errors/repo-required.error.js';
import {UnsupportedForgeOperationError} from '../errors/unsupported-forge-operation.error.js';
import {isSameRepo} from '../repo/is-same-repo.js';
import {parsePullRequestUrl} from '../repo/parse-pull-request-url.js';
import {AuthorRoleCache} from './author-role-cache.js';
import {type ForgeLinks} from './forge-links.js';
import {parseServerUrl, type ServerUrl} from './server-url.js';

/**
 * A repo for {@link GitForgeParams}.
 *
 * @category Internal
 */
export type RepoParams = Omit<RepoRef, 'host'> &
    PartialWithUndefined<{
        /** @default the forge type's main public instance, such as `github.com` */
        host: string;
    }>;

/**
 * Points a forge at one repo, so every method works.
 *
 * @category Internal
 */
export type RepoForgeLocation = {
    repo: Readonly<RepoParams>;
    /** Set `repo.host` instead. */
    host?: undefined;
};

/**
 * Points a forge at a host with no repo, so only methods that span the host work, such as
 * `searchPullRequests`. Use `GitForge.forRepo` to get a forge for one of the host's repos.
 *
 * @category Internal
 */
export type HostForgeLocation = PartialWithUndefined<{
    /** @default the forge type's main public instance, such as `github.com` */
    host: string;
    repo: undefined;
}>;

/**
 * Either {@link RepoForgeLocation} or {@link HostForgeLocation}.
 *
 * @category Internal
 */
export type ForgeLocation = RepoForgeLocation | HostForgeLocation;

/**
 * Params for constructing any {@link GitForge} subclass.
 *
 * @category Internal
 */
export type GitForgeParams<Location extends ForgeLocation = ForgeLocation> = Location & {
    /**
     * Resolved on the first request, so constructing a forge never touches the network or shell.
     * {@link AuthType.Cli} without a `host` uses the forge's host.
     */
    auth: Readonly<AnyForgeAuth>;
} & PartialWithUndefined<{
        /**
         * Sends every HTTP request the forge makes. Pass your own to mock responses in tests or to
         * add logging, proxying, or a custom agent.
         *
         * @default globalThis.fetch
         */
        fetch: typeof globalThis.fetch;
        /**
         * Fails any one HTTP request, including its retries, that takes longer than this with a
         * `ForgeTimeoutError`. A method that sends several requests can take longer in total.
         *
         * @default no timeout
         */
        timeout: Readonly<AnyDuration>;
        /**
         * The server's root URL, for a server that isn't at `https://<host>/`: one on plain HTTP,
         * such as `http://localhost:3000`, or one installed under a sub-path, such as
         * `https://example.com/git`. Its host can stand in for `host`, but must match it when both
         * are set.
         *
         * @default `https://<host>`
         */
        serverUrl: string;
    }>;

/**
 * Fills in the defaults for {@link GitForgeParams}: the host, the repo's host, the CLI login's host,
 * and the server URL.
 *
 * @category Internal
 */
export function resolveGitForgeParams({
    forgeType,
    repo,
    host,
    auth,
    serverUrl,
}: Readonly<
    Pick<GitForgeParams, 'repo' | 'host' | 'auth' | 'serverUrl'> & {forgeType: ForgeType}
>) {
    const parsedServerUrl = serverUrl ? parseServerUrl(serverUrl) : undefined;
    const resolvedHost = (
        repo?.host ||
        host ||
        parsedServerUrl?.host ||
        defaultForgeHosts[forgeType]
    ).toLowerCase();

    if (parsedServerUrl && parsedServerUrl.host !== resolvedHost) {
        throw new Error(
            `Server URL '${serverUrl}' is on '${parsedServerUrl.host}', not the forge's host '${resolvedHost}'.`,
        );
    }

    return {
        host: resolvedHost,
        repo: repo
            ? {
                  ...repo,
                  host: resolvedHost,
              }
            : undefined,
        auth:
            auth.type === AuthType.Cli
                ? {
                      ...auth,
                      host: auth.host || resolvedHost,
                  }
                : auth,
        serverUrl: {
            origin: parsedServerUrl?.origin || `https://${resolvedHost}`,
            basePaths: parsedServerUrl?.basePaths || [],
        },
    };
}

/**
 * Shape definition for {@link GetPullRequestParams}.
 *
 * @category Internal
 */
export const getPullRequestParamsShape = defineShape(
    unionShape(
        {
            number: positiveIntegerShape(),
            headBranch: optionalShape(undefined, {
                alsoUndefined: true,
            }),
            url: optionalShape(undefined, {
                alsoUndefined: true,
            }),
        },
        {
            /**
             * Only matches pull requests whose head branch is in this repo, never a fork's branch
             * with the same name. When several match, an open one wins, then the newest.
             */
            headBranch: nonEmptyStringShape(),
            number: optionalShape(undefined, {
                alsoUndefined: true,
            }),
            url: optionalShape(undefined, {
                alsoUndefined: true,
            }),
        },
        {
            /**
             * A pull request's web page URL. Must be in this forge's repo, or the call throws;
             * check with {@link GitForge.matchPullRequestUrl} first to pick the right forge.
             */
            url: '',
            number: optionalShape(undefined, {
                alsoUndefined: true,
            }),
            headBranch: optionalShape(undefined, {
                alsoUndefined: true,
            }),
        },
    ),
);

/**
 * Params for {@link GitForge.getPullRequest}. Set exactly one of `number`, `headBranch`, or `url`.
 *
 * @category Internal
 */
export type GetPullRequestParams = ReadonlyDeep<typeof getPullRequestParamsShape.runtimeType>;

/**
 * Shape definition for {@link MaxCountParam}.
 *
 * @category Internal
 */
export const maxCountParamShape = defineShape({
    /**
     * A non-negative integer.
     *
     * @default Infinity
     */
    maxCount: optionalShape(maxCountShape(), {
        alsoUndefined: true,
    }),
});

/**
 * The `maxCount` param of every list method.
 *
 * @category Internal
 */
export type MaxCountParam = ReadonlyDeep<typeof maxCountParamShape.runtimeType>;

/**
 * Shape definition for {@link PullRequestIncludeParams}.
 *
 * @category Internal
 */
export const pullRequestIncludeParamsShape = defineShape({
    /**
     * Extra fields to add to each pull request. Each costs extra requests on some forges; see
     * {@link PullRequestInclude}. The result's type only has the fields selected here.
     */
    include: optionalShape(pullRequestIncludeSelectionShape, {
        alsoUndefined: true,
    }),
    /**
     * Checks with these names are left out of every `checkSummary`, such as a required review gate
     * that isn't a test.
     */
    ignoredCheckNames: optionalShape(
        [
            '',
        ],
        {
            alsoUndefined: true,
        },
    ),
});

/**
 * The `include` and `ignoredCheckNames` params of {@link GitForge.listPullRequests} and
 * {@link GitForge.searchPullRequests}.
 *
 * @category Internal
 */
export type PullRequestIncludeParams = ReadonlyDeep<
    typeof pullRequestIncludeParamsShape.runtimeType
>;

/**
 * `Params` with its `include` narrowed to `Selection`, so a method's output type can follow what
 * the caller selected.
 *
 * @category Internal
 */
export type WithPullRequestIncludeSelection<
    Params extends Readonly<PullRequestIncludeParams>,
    Selection extends Readonly<PullRequestIncludeSelection>,
> = Readonly<
    Omit<Params, 'include'> &
        PartialWithUndefined<{
            include: Selection;
        }>
>;

/**
 * Shape definition for {@link AuthorRoleIncludeParams}.
 *
 * @category Internal
 */
export const authorRoleIncludeParamsShape = defineShape({
    /**
     * Extra fields to add to each item. Costs extra requests on some forges; see
     * {@link ItemInclude}. The result's type only has the fields selected here.
     */
    include: optionalShape(authorRoleSelectionShape, {
        alsoUndefined: true,
    }),
});

/**
 * The `include` param of the review and conversation comment methods.
 *
 * @category Internal
 */
export type AuthorRoleIncludeParams = ReadonlyDeep<typeof authorRoleIncludeParamsShape.runtimeType>;

/**
 * Shape definition for {@link ItemIncludeParams}.
 *
 * @category Internal
 */
export const itemIncludeParamsShape = defineShape({
    /**
     * Extra fields to add to each item. Each costs extra requests on some forges; see
     * {@link ItemInclude}. The result's type only has the fields selected here.
     */
    include: optionalShape(itemIncludeSelectionShape, {
        alsoUndefined: true,
    }),
});

/**
 * The `include` param of the thread and details methods.
 *
 * @category Internal
 */
export type ItemIncludeParams = ReadonlyDeep<typeof itemIncludeParamsShape.runtimeType>;

/**
 * Shape definition for {@link ListPullRequestsParams}.
 *
 * @category Internal
 */
export const listPullRequestsParamsShape = defineShape(
    intersectShape(maxCountParamShape, pullRequestIncludeParamsShape, {
        /** @default every state */
        state: optionalShape(enumShape(PullRequestState), {
            alsoUndefined: true,
        }),
        headBranch: optionalShape('', {
            alsoUndefined: true,
        }),
        baseBranch: optionalShape('', {
            alsoUndefined: true,
        }),
        /**
         * Only pull requests that request a review from the current user. On GitHub this goes
         * through search, which lags behind: a pull request you just reviewed can still be
         * returned.
         */
        isReviewRequested: optionalShape(false, {
            alsoUndefined: true,
        }),
        /** @default PullRequestSort.CreatedDescending */
        sort: optionalShape(enumShape(PullRequestSort), {
            alsoUndefined: true,
        }),
    }),
);

/**
 * Params for {@link GitForge.listPullRequests}.
 *
 * @category Internal
 */
export type ListPullRequestsParams = ReadonlyDeep<typeof listPullRequestsParamsShape.runtimeType>;

/**
 * Output from every `GitForge` list method, such as {@link GitForge.listPullRequests}.
 *
 * @category Internal
 */
export type ListOutput<Item> = {
    items: Item[];
    /** `true` when `maxCount` cut off results that the forge had. */
    isTruncated: boolean;
};

/**
 * Shape definition for {@link PullRequestNumberParams}.
 *
 * @category Internal
 */
export const pullRequestNumberParamsShape = defineShape({
    pullRequestNumber: positiveIntegerShape(),
});

/**
 * Identifies a pull request in the forge's repo.
 *
 * @category Internal
 */
export type PullRequestNumberParams = ReadonlyDeep<typeof pullRequestNumberParamsShape.runtimeType>;

/**
 * Shape definition for {@link ListPullRequestItemsParams}.
 *
 * @category Internal
 */
export const listPullRequestItemsParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, maxCountParamShape),
);

/**
 * Params for listing a pull request's reviews or comments.
 *
 * @category Internal
 */
export type ListPullRequestItemsParams = ReadonlyDeep<
    typeof listPullRequestItemsParamsShape.runtimeType
>;

/**
 * Shape definition for {@link ListAuthoredItemsParams}.
 *
 * @category Internal
 */
export const listAuthoredItemsParamsShape = defineShape(
    intersectShape(listPullRequestItemsParamsShape, authorRoleIncludeParamsShape),
);

/**
 * Params for {@link GitForge.listReviews} and {@link GitForge.listIssueComments}.
 *
 * @category Internal
 */
export type ListAuthoredItemsParams = ReadonlyDeep<typeof listAuthoredItemsParamsShape.runtimeType>;

/**
 * Shape definition for {@link ListReviewThreadsParams}.
 *
 * @category Internal
 */
export const listReviewThreadsParamsShape = defineShape(
    intersectShape(listPullRequestItemsParamsShape, itemIncludeParamsShape),
);

/**
 * Params for {@link GitForge.listReviewThreads}.
 *
 * @category Internal
 */
export type ListReviewThreadsParams = ReadonlyDeep<typeof listReviewThreadsParamsShape.runtimeType>;

/**
 * Shape definition for {@link ReviewIdParams}.
 *
 * @category Internal
 */
export const reviewIdParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        reviewId: '',
    }),
);

/**
 * Identifies a review on a pull request.
 *
 * @category Internal
 */
export type ReviewIdParams = ReadonlyDeep<typeof reviewIdParamsShape.runtimeType>;

/**
 * Shape definition for {@link GetReviewParams}.
 *
 * @category Internal
 */
export const getReviewParamsShape = defineShape(
    intersectShape(reviewIdParamsShape, authorRoleIncludeParamsShape),
);

/**
 * Params for {@link GitForge.getReview}.
 *
 * @category Internal
 */
export type GetReviewParams = ReadonlyDeep<typeof getReviewParamsShape.runtimeType>;

/**
 * Shape definition for {@link ListReviewCommentsParams}.
 *
 * @category Internal
 */
export const listReviewCommentsParamsShape = defineShape(
    intersectShape(getReviewParamsShape, maxCountParamShape),
);

/**
 * Params for {@link GitForge.listReviewComments}.
 *
 * @category Internal
 */
export type ListReviewCommentsParams = ReadonlyDeep<
    typeof listReviewCommentsParamsShape.runtimeType
>;

/**
 * Shape definition for {@link CreateReviewParams}.
 *
 * @category Internal
 */
export const createReviewParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        /**
         * Must be a commit the pull request still has. Comment line numbers refer to the file at
         * this commit. A comment without a line is a whole-file comment, which needs
         * `ForgeCapability.FileReviewComments`.
         */
        commitSha: '',
        /** Omit to leave the review pending. */
        verdict: optionalShape(enumShape(ReviewVerdict), {
            alsoUndefined: true,
        }),
        /** Raw markdown. */
        body: optionalShape('', {
            alsoUndefined: true,
        }),
        comments: optionalShape(
            [
                newReviewCommentShape,
            ],
            {
                alsoUndefined: true,
            },
        ),
    }),
);

/**
 * Params for {@link GitForge.createReview}.
 *
 * @category Internal
 */
export type CreateReviewParams = ReadonlyDeep<typeof createReviewParamsShape.runtimeType>;

/**
 * Shape definition for {@link AddPendingReviewCommentsParams}.
 *
 * @category Internal
 */
export const addPendingReviewCommentsParamsShape = defineShape(
    intersectShape(reviewIdParamsShape, {
        comments: [
            newReviewCommentShape,
        ],
    }),
);

/**
 * Params for {@link GitForge.addPendingReviewComments}.
 *
 * @category Internal
 */
export type AddPendingReviewCommentsParams = ReadonlyDeep<
    typeof addPendingReviewCommentsParamsShape.runtimeType
>;

/**
 * Shape definition for {@link SubmitPendingReviewParams}.
 *
 * @category Internal
 */
export const submitPendingReviewParamsShape = defineShape(
    intersectShape(reviewIdParamsShape, {
        verdict: enumShape(ReviewVerdict),
        /** Raw markdown. */
        body: optionalShape('', {
            alsoUndefined: true,
        }),
        /**
         * Only GitLab uses this: an approval fails when the merge request's head is no longer this
         * commit. GitHub and Gitea ignore it, because their submit APIs take no commit.
         */
        commitSha: optionalShape('', {
            alsoUndefined: true,
        }),
    }),
);

/**
 * Params for {@link GitForge.submitPendingReview}.
 *
 * @category Internal
 */
export type SubmitPendingReviewParams = ReadonlyDeep<
    typeof submitPendingReviewParamsShape.runtimeType
>;

/**
 * Shape definition for {@link CreateIssueCommentParams}.
 *
 * @category Internal
 */
export const createIssueCommentParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        /** Raw markdown. */
        body: '',
    }),
);

/**
 * Params for {@link GitForge.createIssueComment}.
 *
 * @category Internal
 */
export type CreateIssueCommentParams = ReadonlyDeep<
    typeof createIssueCommentParamsShape.runtimeType
>;

/**
 * Shape definition for {@link UpdatePullRequestParams}.
 *
 * @category Internal
 */
export const updatePullRequestParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        title: optionalShape('', {
            alsoUndefined: true,
        }),
        /** Raw markdown. */
        body: optionalShape('', {
            alsoUndefined: true,
        }),
    }),
);

/**
 * Params for {@link GitForge.updatePullRequest}. Omitted fields are left unchanged.
 *
 * @category Internal
 */
export type UpdatePullRequestParams = ReadonlyDeep<typeof updatePullRequestParamsShape.runtimeType>;

/**
 * Shape definition for {@link AddAssigneesParams}.
 *
 * @category Internal
 */
export const addAssigneesParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        usernames: [
            '',
        ],
    }),
);

/**
 * Params for {@link GitForge.addAssignees}.
 *
 * @category Internal
 */
export type AddAssigneesParams = ReadonlyDeep<typeof addAssigneesParamsShape.runtimeType>;

/**
 * Shape definition for {@link RequestReviewersParams}.
 *
 * @category Internal
 */
export const requestReviewersParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        usernames: optionalShape(
            [
                '',
            ],
            {
                alsoUndefined: true,
            },
        ),
        /** Team slugs within the repo's organization. */
        teamSlugs: optionalShape(
            [
                '',
            ],
            {
                alsoUndefined: true,
            },
        ),
    }),
);

/**
 * Params for {@link GitForge.requestReviewers}.
 *
 * @category Internal
 */
export type RequestReviewersParams = ReadonlyDeep<typeof requestReviewersParamsShape.runtimeType>;

/**
 * Shape definition for {@link MarkFilesViewedParams}.
 *
 * @category Internal
 */
export const markFilesViewedParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        /** Paths relative to the repo root, as they appear in the pull request's diff. */
        paths: [
            '',
        ],
    }),
);

/**
 * Params for {@link GitForge.markFilesViewed}.
 *
 * @category Internal
 */
export type MarkFilesViewedParams = ReadonlyDeep<typeof markFilesViewedParamsShape.runtimeType>;

/**
 * Shape definition for {@link SearchPullRequestsParams}.
 *
 * @category Internal
 */
export const searchPullRequestsParamsShape = defineShape(
    intersectShape(maxCountParamShape, pullRequestIncludeParamsShape, {
        /** @default every state */
        state: optionalShape(enumShape(PullRequestState), {
            alsoUndefined: true,
        }),
        /** Only pull requests that request a review from the current user or one of their teams. */
        isReviewRequested: optionalShape(false, {
            alsoUndefined: true,
        }),
        /**
         * Only pull requests the current user is involved in. What counts differs by forge: GitHub
         * matches authored, assigned, mentioned, or commented on. Gitea and Forgejo match authored,
         * assigned, mentioned, review requested, or reviewed, but can't match commented on. GitLab
         * matches authored, assigned, or reviewer.
         */
        isInvolved: optionalShape(false, {
            alsoUndefined: true,
        }),
        /** Only pull requests assigned to the current user. */
        isAssigned: optionalShape(false, {
            alsoUndefined: true,
        }),
        /** Only pull requests authored by the current user. */
        isAuthored: optionalShape(false, {
            alsoUndefined: true,
        }),
        /** Only pull requests the current user has submitted a review on. */
        isReviewedByViewer: optionalShape(false, {
            alsoUndefined: true,
        }),
        /**
         * Only pull requests that request a review from the current user themselves, not only from
         * one of their teams.
         */
        isRequestedDirectly: optionalShape(false, {
            alsoUndefined: true,
        }),
        /**
         * `true` for only draft pull requests, `false` for only non-draft pull requests.
         *
         * @default both
         */
        isDraft: optionalShape(false, {
            alsoUndefined: true,
        }),
        /**
         * `true` for only pull requests with at least one assignee, `false` for only pull requests
         * with none.
         *
         * @default both
         */
        hasAssignees: optionalShape(false, {
            alsoUndefined: true,
        }),
        /** Only pull requests whose base repo is one of these. Repos on another host never match. */
        repos: optionalShape(
            [
                repoRefShape,
            ],
            {
                alsoUndefined: true,
            },
        ),
        /** Leaves out pull requests whose base repo is one of these. */
        excludedRepos: optionalShape(
            [
                repoRefShape,
            ],
            {
                alsoUndefined: true,
            },
        ),
        /** Leaves out pull requests in archived repos. */
        isArchivedExcluded: optionalShape(false, {
            alsoUndefined: true,
        }),
        /** Leaves out pull requests matching any of these. */
        not: optionalShape(
            {
                /** Leaves out pull requests assigned to the current user. */
                isAssigned: optionalShape(false, {
                    alsoUndefined: true,
                }),
                /** Leaves out pull requests authored by the current user. */
                isAuthored: optionalShape(false, {
                    alsoUndefined: true,
                }),
                /**
                 * Leaves out pull requests that request a review from the current user or one of
                 * their teams.
                 */
                isReviewRequested: optionalShape(false, {
                    alsoUndefined: true,
                }),
            },
            {
                alsoUndefined: true,
            },
        ),
        createdAfter: optionalShape(fullDateShape, {
            alsoUndefined: true,
        }),
        /** @default PullRequestSort.CreatedDescending */
        sort: optionalShape(enumShape(PullRequestSort), {
            alsoUndefined: true,
        }),
    }),
);

/**
 * Params for {@link GitForge.searchPullRequests}. Every filter is relative to the current user.
 *
 * @category Internal
 */
export type SearchPullRequestsParams = ReadonlyDeep<
    typeof searchPullRequestsParamsShape.runtimeType
>;

/**
 * Output from {@link GitForge.searchPullRequests}, whose items are `Item`.
 *
 * @category Internal
 */
export type SearchPullRequestsOutput<Item = PullRequest> = ListOutput<Item> & {
    /** The forge's API budget after the search. `undefined` when the forge doesn't report one. */
    rateLimit:
        | (RateLimit & {
              /**
               * What this search cost, summed across its requests. Looking up the current user
               * isn't included.
               */
              cost: number;
          })
        | undefined;
};

/**
 * Shape definition for {@link GetPullRequestDetailsParams}.
 *
 * @category Internal
 */
export const getPullRequestDetailsParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, itemIncludeParamsShape, {
        /**
         * Checks with these names are left out of `pullRequest.checkSummary`, but still listed in
         * `checks`.
         */
        ignoredCheckNames: optionalShape(
            [
                '',
            ],
            {
                alsoUndefined: true,
            },
        ),
    }),
);

/**
 * Params for {@link GitForge.getPullRequestDetails}.
 *
 * @category Internal
 */
export type GetPullRequestDetailsParams = ReadonlyDeep<
    typeof getPullRequestDetailsParamsShape.runtimeType
>;

/**
 * Shape definition for {@link ReplyToThreadParams}.
 *
 * @category Internal
 */
export const replyToThreadParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        threadId: '',
        /** Raw markdown. */
        body: '',
    }),
);

/**
 * Params for {@link GitForge.replyToThread}.
 *
 * @category Internal
 */
export type ReplyToThreadParams = ReadonlyDeep<typeof replyToThreadParamsShape.runtimeType>;

/**
 * Shape definition for {@link SetThreadResolvedParams}.
 *
 * @category Internal
 */
export const setThreadResolvedParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        threadId: '',
        isResolved: false,
    }),
);

/**
 * Params for {@link GitForge.setThreadResolved}.
 *
 * @category Internal
 */
export type SetThreadResolvedParams = ReadonlyDeep<typeof setThreadResolvedParamsShape.runtimeType>;

/**
 * Shape definition for {@link SetReactionParams}.
 *
 * @category Internal
 */
export const setReactionParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        /** A conversation comment or review thread comment from this pull request. */
        commentId: '',
        reaction: enumShape(Reaction),
        /** `true` adds the current user's reaction, `false` removes it. */
        hasReacted: false,
    }),
);

/**
 * Params for {@link GitForge.setReaction}.
 *
 * @category Internal
 */
export type SetReactionParams = ReadonlyDeep<typeof setReactionParamsShape.runtimeType>;

/**
 * Shape definition for {@link MergePullRequestParams}.
 *
 * @category Internal
 */
export const mergePullRequestParamsShape = defineShape(
    intersectShape(pullRequestNumberParamsShape, {
        method: enumShape(MergeMethod),
        /**
         * The merge or squash commit's title. Ignored for {@link MergeMethod.Rebase}. GitLab has no
         * separate title field: it joins `commitTitle` and `commitMessage` into the whole commit
         * message, so setting only one drops the default of the other.
         */
        commitTitle: optionalShape('', {
            alsoUndefined: true,
        }),
        /**
         * The merge or squash commit's message body. Ignored for {@link MergeMethod.Rebase}. See
         * `commitTitle` for how GitLab joins the two.
         */
        commitMessage: optionalShape('', {
            alsoUndefined: true,
        }),
        /** Refuses to merge if the head has moved past this commit since you last looked. */
        expectedHeadSha: optionalShape('', {
            alsoUndefined: true,
        }),
        /**
         * Deletes the head branch after the merge, or after the scheduled merge happens. GitHub
         * leaves the branch of a pull request from a fork alone, with no error.
         */
        isBranchDeletedAfter: optionalShape(false, {
            alsoUndefined: true,
        }),
        /**
         * Merges once the pull request's checks pass and its approvals are in, instead of now. The
         * pull request can stay open for a while, so `mergePullRequest` returns `isMerged: false`.
         * On a pull request that can already be merged, forges merge it immediately or reject the
         * request; see the output.
         */
        isAutoMerge: optionalShape(false, {
            alsoUndefined: true,
        }),
    }),
);

/**
 * Params for {@link GitForge.mergePullRequest}.
 *
 * @category Internal
 */
export type MergePullRequestParams = ReadonlyDeep<typeof mergePullRequestParamsShape.runtimeType>;

/**
 * Output from {@link GitForge.mergePullRequest}.
 *
 * @category Internal
 */
export type MergePullRequestOutput = {
    /** `false` when `isAutoMerge` scheduled the merge for later instead of merging now. */
    isMerged: boolean;
};

/**
 * Shape definition for {@link CreatePullRequestParams}.
 *
 * @category Internal
 */
export const createPullRequestParamsShape = defineShape({
    title: '',
    /** Raw markdown. */
    body: optionalShape('', {
        alsoUndefined: true,
    }),
    baseBranch: '',
    /** A branch in `headRepo`. */
    headBranch: '',
    /**
     * The fork that has `headBranch`, on this forge's host.
     *
     * @default the forge's repo
     */
    headRepo: optionalShape(repoRefShape, {
        alsoUndefined: true,
    }),
    /**
     * GitLab and Gitea and Forgejo have no draft flag at creation, so they mark the title with a
     * prefix; see {@link PullRequest.isDraft}.
     */
    isDraft: optionalShape(false, {
        alsoUndefined: true,
    }),
});

/**
 * Params for {@link GitForge.createPullRequest}.
 *
 * @category Internal
 */
export type CreatePullRequestParams = ReadonlyDeep<typeof createPullRequestParamsShape.runtimeType>;

/**
 * Shape definition for {@link GetFileContentsParams}.
 *
 * @category Internal
 */
export const getFileContentsParamsShape = defineShape({
    /** A branch, tag, or commit sha. */
    ref: '',
    /** Relative to the repo root. */
    path: '',
});

/**
 * Params for {@link GitForge.getFileContents}.
 *
 * @category Internal
 */
export type GetFileContentsParams = ReadonlyDeep<typeof getFileContentsParamsShape.runtimeType>;

/**
 * Shape definition for {@link MatchPullRequestUrlParams}.
 *
 * @category Internal
 */
export const matchPullRequestUrlParamsShape = defineShape({
    url: '',
});

/**
 * Params for {@link GitForge.matchPullRequestUrl}.
 *
 * @category Internal
 */
export type MatchPullRequestUrlParams = ReadonlyDeep<
    typeof matchPullRequestUrlParamsShape.runtimeType
>;

/**
 * Shape definition for {@link RenderMarkdownParams}.
 *
 * @category Internal
 */
export const renderMarkdownParamsShape = defineShape({
    /** Raw markdown. */
    text: '',
});

/**
 * Params for {@link GitForge.renderMarkdown}.
 *
 * @category Internal
 */
export type RenderMarkdownParams = ReadonlyDeep<typeof renderMarkdownParamsShape.runtimeType>;

/**
 * Shape definition for {@link FindPullRequestForCommitParams}.
 *
 * @category Internal
 */
export const findPullRequestForCommitParamsShape = defineShape({
    commitSha: '',
});

/**
 * Params for {@link GitForge.findPullRequestForCommit}.
 *
 * @category Internal
 */
export type FindPullRequestForCommitParams = ReadonlyDeep<
    typeof findPullRequestForCommitParamsShape.runtimeType
>;

/**
 * Shape definition for {@link GetReleaseByTagParams}.
 *
 * @category Internal
 */
export const getReleaseByTagParamsShape = defineShape({
    tagName: '',
});

/**
 * Params for {@link GitForge.getReleaseByTag}.
 *
 * @category Internal
 */
export type GetReleaseByTagParams = ReadonlyDeep<typeof getReleaseByTagParamsShape.runtimeType>;

/**
 * Shape definition for {@link CreateReleaseParams}.
 *
 * @category Internal
 */
export const createReleaseParamsShape = defineShape({
    /** Created from `targetCommitish` when the tag doesn't exist yet. */
    tagName: '',
    /** A branch or commit sha. @default the repo's default branch */
    targetCommitish: optionalShape('', {
        alsoUndefined: true,
    }),
    /** @default the tag name, on forges that require one */
    name: optionalShape('', {
        alsoUndefined: true,
    }),
    /** Raw markdown. */
    body: optionalShape('', {
        alsoUndefined: true,
    }),
    isDraft: optionalShape(false, {
        alsoUndefined: true,
    }),
    isPrerelease: optionalShape(false, {
        alsoUndefined: true,
    }),
    /**
     * Marks the release as the repo's latest, or not. Only supported when `getCapabilities()` has
     * `ForgeCapability.SetReleaseLatest` set to `true`; other forges always treat the newest
     * release as the latest.
     *
     * @default the forge's own choice
     */
    isLatest: optionalShape(false, {
        alsoUndefined: true,
    }),
});

/**
 * Params for {@link GitForge.createRelease}.
 *
 * @category Internal
 */
export type CreateReleaseParams = ReadonlyDeep<typeof createReleaseParamsShape.runtimeType>;

/**
 * Shape definition for {@link UpdateReleaseParams}.
 *
 * @category Internal
 */
export const updateReleaseParamsShape = defineShape({
    releaseId: '',
    name: optionalShape('', {
        alsoUndefined: true,
    }),
    /** Raw markdown. */
    body: optionalShape('', {
        alsoUndefined: true,
    }),
    isDraft: optionalShape(false, {
        alsoUndefined: true,
    }),
    isPrerelease: optionalShape(false, {
        alsoUndefined: true,
    }),
    /**
     * Marks the release as the repo's latest, or not. Only supported when `getCapabilities()` has
     * `ForgeCapability.SetReleaseLatest` set to `true`; other forges always treat the newest
     * release as the latest.
     *
     * @default the forge's own choice
     */
    isLatest: optionalShape(false, {
        alsoUndefined: true,
    }),
});

/**
 * Params for {@link GitForge.updateRelease}. Omitted fields are left unchanged.
 *
 * @category Internal
 */
export type UpdateReleaseParams = ReadonlyDeep<typeof updateReleaseParamsShape.runtimeType>;

/**
 * Shape definition for {@link UploadReleaseAssetParams}.
 *
 * @category Internal
 */
export const uploadReleaseAssetParamsShape = defineShape({
    releaseId: '',
    /** The file name shown on the release. */
    name: '',
    contents: classShape(Uint8Array<ArrayBuffer>),
    /** @default 'application/octet-stream' */
    contentType: optionalShape('', {
        alsoUndefined: true,
    }),
});

/**
 * Params for {@link GitForge.uploadReleaseAsset}.
 *
 * @category Internal
 */
export type UploadReleaseAssetParams = ReadonlyDeep<
    typeof uploadReleaseAssetParamsShape.runtimeType
>;

/**
 * Shape definition for {@link ListCiRunsParams}.
 *
 * @category Internal
 */
export const listCiRunsParamsShape = intersectShape(
    maxCountParamShape,
    defineShape({
        /**
         * The workflow's file name, such as `tests.yml`, on GitHub, Gitea, and Forgejo. The
         * pipeline's `name` on GitLab. Matches {@link CiRun.workflow}.
         *
         * @default every workflow
         */
        workflow: optionalShape('', {
            alsoUndefined: true,
        }),
        /** @default every branch */
        branch: optionalShape('', {
            alsoUndefined: true,
        }),
    }),
);

/**
 * Params for {@link GitForge.listCiRuns}.
 *
 * @category Internal
 */
export type ListCiRunsParams = ReadonlyDeep<typeof listCiRunsParamsShape.runtimeType>;

/**
 * Shape definition for {@link CiRunIdParams}.
 *
 * @category Internal
 */
export const ciRunIdParamsShape = defineShape({
    /** A {@link CiRun.id}. */
    ciRunId: '',
});

/**
 * Params for the {@link GitForge} methods that act on one CI run.
 *
 * @category Internal
 */
export type CiRunIdParams = ReadonlyDeep<typeof ciRunIdParamsShape.runtimeType>;

/**
 * Shape definition for {@link GetJobLogParams}.
 *
 * @category Internal
 */
export const getJobLogParamsShape = defineShape({
    /** A {@link CiJob.id}. */
    jobId: '',
});

/**
 * Params for {@link GitForge.getJobLog}.
 *
 * @category Internal
 */
export type GetJobLogParams = ReadonlyDeep<typeof getJobLogParamsShape.runtimeType>;

function selectAuthorRoles<
    const Item extends Readonly<AuthorRoleFields>,
    const Selection extends Readonly<ItemIncludeSelection>,
>({
    items,
    selection,
}: Readonly<{
    items: ReadonlyArray<Item>;
    selection: Selection | undefined;
}>) {
    return items.map((item) => {
        return selectAuthorRole({
            item,
            selection,
        });
    });
}

/**
 * One API for every forge. Get an instance from `createForge`, or construct a subclass such as
 * `GithubForge` directly to reach its forge-specific extras. Subclass this to fake a forge in
 * tests.
 *
 * @category Main
 */
export abstract class GitForge {
    public abstract readonly forgeType: ForgeType;
    /** The forge server's host name, such as `github.com`. Also `repo.host` when there is a repo. */
    public abstract readonly host: string;
    /**
     * `undefined` for a host-level forge, whose repo-scoped methods all throw `RepoRequiredError`.
     * See {@link GitForge.forRepo}.
     */
    public abstract readonly repo: Readonly<RepoRef> | undefined;
    /** What this forge calls things, for building user-facing messages. */
    public abstract readonly terms: Readonly<ForgeTerms>;
    /** Web page URLs in {@link GitForge.repo}. Every link throws `RepoRequiredError` without one. */
    public abstract readonly links: Readonly<ForgeLinks>;
    /** Where the server's API and web pages are, from `GitForgeParams.serverUrl`. */
    public abstract readonly serverUrl: Readonly<ServerUrl>;

    /**
     * Shared with every forge from {@link GitForge.forRepo}, so a user's role is looked up once.
     * Forges that pay per author for `authorRole` read and fill it.
     */
    protected readonly authorRoleCache = new AuthorRoleCache();

    /** Shared with every forge from {@link GitForge.forRepo}, so the server is asked only once. */
    protected readonly capabilitiesCache: {
        promise: Promise<Readonly<Record<ForgeCapability, boolean>>> | undefined;
    } = {
        promise: undefined,
    };

    /**
     * Which of the optional operations this forge's server supports. An operation set to `false`
     * always throws `UnsupportedForgeOperationError`. Some forges ask the server for its version on
     * the first call; the answer is cached, but a failed lookup is retried on the next call.
     */
    public async getCapabilities() {
        if (!this.capabilitiesCache.promise) {
            const promise = Promise.resolve(this.resolveCapabilities());
            this.capabilitiesCache.promise = promise;
            promise.catch(() => {
                if (this.capabilitiesCache.promise === promise) {
                    this.capabilitiesCache.promise = undefined;
                }
            });
        }
        return await this.capabilitiesCache.promise;
    }

    /** The user that the forge's credential belongs to. */
    public abstract getCurrentUser(): Promise<ForgeUser>;
    /**
     * Same as {@link GitForge.getCurrentUser}, but resolves to the auth failure instead of throwing
     * it, for checking a credential up front. Any other error, such as a network failure, still
     * throws.
     */
    public async checkAuth(): Promise<CheckAuthOutput> {
        try {
            return {
                user: await this.getCurrentUser(),
            };
        } catch (error) {
            if (error instanceof ForgeAuthError) {
                return {
                    authError: error,
                };
            }
            throw error;
        }
    }
    /**
     * The credential's current API budget. `undefined` when the forge doesn't report one: always on
     * Gitea and Forgejo, and on GitLab instances with rate limiting turned off. On GitHub this is
     * the GraphQL budget, which `searchPullRequests` and `getPullRequestDetails` spend; REST calls
     * draw from a separate budget. On GitLab this is the limit from the most recent response, so it
     * is `undefined` until the forge has made a request.
     */
    public abstract getRateLimit(): Promise<RateLimit | undefined>;
    /** Settings and metadata for {@link GitForge.repo}. */
    public abstract getRepo(): Promise<Repo>;
    /**
     * A forge for one of this forge's host's repos, sharing this forge's credential, settings, and
     * cached capabilities. Never touches the network.
     *
     * @throws Error When `repo.host` isn't {@link GitForge.host}.
     */
    public forRepo(repo: Readonly<RepoRef>): RepoGitForge<this> {
        const host = repo.host.toLowerCase();
        if (host !== this.host) {
            throw new Error(
                `Cannot use this ${this.forgeType} forge for '${this.host}' with a repo on '${repo.host}'. Create a separate forge for that host.`,
            );
        }
        return this.createForRepo({
            ...repo,
            host,
        }) satisfies GitForge as RepoGitForge<this>;
    }
    /**
     * Pull requests in this repo that match every given filter, newest first by default, with the
     * fields selected in `include`.
     */
    public async listPullRequests<
        const Selection extends
            Readonly<PullRequestIncludeSelection> = Readonly<PullRequestIncludeSelection>,
    >(params: WithPullRequestIncludeSelection<ListPullRequestsParams, Selection> = {}) {
        const output = await this.implementListPullRequests(params);

        return {
            ...output,
            items: output.items.map((pullRequest) => {
                return selectIncludedFields({
                    pullRequest,
                    selection: params.include,
                });
            }),
        };
    }
    /**
     * Pull requests across every repo the current user can see, with the fields selected in
     * `include`. Searches go through the forge's search index, which lags behind: a pull request
     * you just reviewed can still match `isReviewRequested`.
     */
    public async searchPullRequests<
        const Selection extends
            Readonly<PullRequestIncludeSelection> = Readonly<PullRequestIncludeSelection>,
    >(params: WithPullRequestIncludeSelection<SearchPullRequestsParams, Selection> = {}) {
        const output = await this.implementSearchPullRequests(params);

        return {
            ...output,
            items: output.items.map((pullRequest) => {
                return selectIncludedFields({
                    pullRequest,
                    selection: params.include,
                });
            }),
        };
    }
    /**
     * Every review on the pull request, oldest first. Includes the current user's pending review,
     * but never anyone else's.
     */
    public async listReviews<
        const Selection extends Readonly<AuthorRoleSelection> = Readonly<AuthorRoleSelection>,
    >(params: WithItemIncludeSelection<ListAuthoredItemsParams, Selection>) {
        const output = await this.implementListReviews(params);

        return {
            ...output,
            items: selectAuthorRoles({
                items: output.items,
                selection: params.include,
            }) satisfies ReadonlyArray<Omit<Review, 'authorRole'>> as IncludedReview<Selection>[],
        } satisfies ListOutput<Review>;
    }
    /** Resolves to `undefined` when the review doesn't exist. */
    public async getReview<
        const Selection extends Readonly<AuthorRoleSelection> = Readonly<AuthorRoleSelection>,
    >(params: WithItemIncludeSelection<GetReviewParams, Selection>) {
        const review = await this.implementGetReview(params);

        return review
            ? (selectAuthorRole({
                  item: review,
                  selection: params.include,
              }) satisfies Omit<Review, 'authorRole'> as IncludedReview<Selection>)
            : undefined;
    }
    /**
     * The file comments in one review, oldest first. With `ItemInclude.AuthorRoles`, each comment's
     * `authorRole` is the role of the review's author.
     *
     * GitLab doesn't group submitted comments by review, so there it only returns comments for the
     * current user's pending review and is empty for every other review.
     */
    public async listReviewComments<
        const Selection extends Readonly<AuthorRoleSelection> = Readonly<AuthorRoleSelection>,
    >(params: WithItemIncludeSelection<ListReviewCommentsParams, Selection>) {
        const output = await this.implementListReviewComments(params);

        return {
            ...output,
            items: selectAuthorRoles({
                items: output.items,
                selection: params.include,
            }) satisfies ReadonlyArray<
                Omit<ReviewComment, 'authorRole'>
            > as IncludedReviewComment<Selection>[],
        } satisfies ListOutput<ReviewComment>;
    }
    /** Comments in the pull request's conversation, oldest first. */
    public async listIssueComments<
        const Selection extends Readonly<AuthorRoleSelection> = Readonly<AuthorRoleSelection>,
    >(params: WithItemIncludeSelection<ListAuthoredItemsParams, Selection>) {
        const output = await this.implementListIssueComments(params);

        return {
            ...output,
            items: selectAuthorRoles({
                items: output.items,
                selection: params.include,
            }) satisfies ReadonlyArray<
                Omit<IssueComment, 'authorRole'>
            > as IncludedIssueComment<Selection>[],
        } satisfies ListOutput<IssueComment>;
    }
    /**
     * Creates a review with single-line comments on the new side of the diff. Forges allow only one
     * pending review per user, so check {@link GitForge.getPendingReview} before creating a pending
     * one.
     *
     * A comment without a `line` is a whole-file comment. Only supported when `getCapabilities()`
     * has `ForgeCapability.FileReviewComments` set to `true`.
     *
     * Never retried. After an error, compare {@link GitForge.listReviews} with what it returned
     * before: the forge may have created the review anyway.
     *
     * @throws `UnsupportedForgeOperationError` When a comment has no `line` and the forge doesn't
     *   support whole-file comments.
     */
    public async createReview(params: Readonly<CreateReviewParams>) {
        await this.assertFileCommentsSupported(params.comments);
        return await this.implementCreateReview(params);
    }
    /**
     * Adds comments to a pending review, one at a time and in order. Only supported when
     * `getCapabilities()` has `ForgeCapability.AddPendingReviewComments` set to `true`. A comment
     * without a `line` is a whole-file comment, which also needs
     * `ForgeCapability.FileReviewComments`.
     *
     * Never retried. After an error, check {@link GitForge.listReviewComments} to see which comments
     * were added.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async addPendingReviewComments(params: Readonly<AddPendingReviewCommentsParams>) {
        await this.assertFileCommentsSupported(params.comments);
        return await this.runSupported({
            capability: ForgeCapability.AddPendingReviewComments,
            implementation: this.implementAddPendingReviewComments?.bind(this),
            params,
        });
    }
    /**
     * Submits the current user's pending review.
     *
     * Never retried. After an error, check the `state` from {@link GitForge.getReview}.
     */
    public abstract submitPendingReview(
        params: Readonly<SubmitPendingReviewParams>,
    ): Promise<Review>;
    /**
     * Never retried. After an error, check {@link GitForge.listIssueComments}: the forge may have
     * created the comment anyway.
     */
    public abstract createIssueComment(
        params: Readonly<CreateIssueCommentParams>,
    ): Promise<IssueComment>;
    /**
     * Never retried. After an error, check {@link GitForge.getPullRequest}.
     *
     * GitLab, Gitea, and Forgejo keep the draft state in the title (`PullRequest.isDraft`), so a
     * `title` that leaves out the draft prefix makes a draft pull request ready for review. GitHub
     * keeps them apart.
     */
    public abstract updatePullRequest(
        params: Readonly<UpdatePullRequestParams>,
    ): Promise<PullRequest>;
    /** Never retried. */
    public abstract addAssignees(params: Readonly<AddAssigneesParams>): Promise<void>;
    /**
     * Never retried.
     *
     * @throws `UnsupportedForgeOperationError` When `teamSlugs` is non-empty and the forge doesn't
     *   support team review requests.
     */
    public async requestReviewers(params: Readonly<RequestReviewersParams>) {
        if (
            params.teamSlugs?.length &&
            !(await this.getCapabilities())[ForgeCapability.TeamReviewRequests]
        ) {
            throw new UnsupportedForgeOperationError({
                forgeType: this.forgeType,
                capability: ForgeCapability.TeamReviewRequests,
            });
        }
        await this.implementRequestReviewers(params);
    }
    /**
     * Marks files as viewed by the current user, like ticking "Viewed" on a file in the pull
     * request's diff. Only supported when `getCapabilities()` has `ForgeCapability.MarkFilesViewed`
     * set to `true`.
     *
     * A path the forge rejects, such as one the pull request doesn't change, lands in `failedPaths`
     * instead of throwing. The other paths are still marked.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async markFilesViewed(params: Readonly<MarkFilesViewedParams>) {
        return await this.runSupported({
            capability: ForgeCapability.MarkFilesViewed,
            implementation: this.implementMarkFilesViewed?.bind(this),
            params,
        });
    }
    /**
     * The pull request with every {@link PullRequestInclude} field except `AuthorRoles`, plus its
     * checks, reviews, review threads, and conversation, in as few requests as the forge allows.
     * `include` adds {@link ItemInclude} fields to all of them, with `AuthorRoles` also covering the
     * pull request itself.
     */
    public async getPullRequestDetails<
        const Selection extends Readonly<ItemIncludeSelection> = Readonly<ItemIncludeSelection>,
    >(
        params: WithItemIncludeSelection<GetPullRequestDetailsParams, Selection>,
    ): Promise<PullRequestDetails<Selection> | undefined> {
        const details = await this.implementGetPullRequestDetails(params);

        if (!details) {
            return undefined;
        }

        return {
            pullRequest: selectAuthorRole({
                item: details.pullRequest,
                selection: params.include,
            }),
            checks: details.checks,
            reviews: details.reviews.map((review) => {
                return selectAuthorRole({
                    item: review,
                    selection: params.include,
                });
            }),
            threads: details.threads.map((thread) => {
                return selectThreadFields({
                    thread,
                    selection: params.include,
                });
            }),
            comments: details.comments.map((comment) => {
                return selectCommentFields({
                    comment,
                    selection: params.include,
                });
            }),
        } satisfies Readonly<
            Record<keyof PullRequestDetails, unknown>
        > as PullRequestDetails<Selection>;
    }
    /** Every review thread on the pull request, oldest first. */
    public async listReviewThreads<
        const Selection extends Readonly<ItemIncludeSelection> = Readonly<ItemIncludeSelection>,
    >(params: WithItemIncludeSelection<ListReviewThreadsParams, Selection>) {
        const output = await this.implementListReviewThreads(params);

        return {
            ...output,
            items: output.items.map((thread) => {
                return selectThreadFields({
                    thread,
                    selection: params.include,
                });
            }),
        } satisfies ListOutput<ReviewThread> as ListOutput<IncludedReviewThread<Selection>>;
    }
    /**
     * Only supported when `getCapabilities()` has `ForgeCapability.ReplyToThread` set to `true`.
     *
     * Never retried. After an error, check {@link GitForge.listReviewThreads}.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async replyToThread(params: Readonly<ReplyToThreadParams>) {
        return await this.runSupported({
            capability: ForgeCapability.ReplyToThread,
            implementation: this.implementReplyToThread?.bind(this),
            params,
        });
    }
    /**
     * Only supported when `getCapabilities()` has `ForgeCapability.SetThreadResolved` set to
     * `true`.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async setThreadResolved(params: Readonly<SetThreadResolvedParams>) {
        await this.runSupported({
            capability: ForgeCapability.SetThreadResolved,
            implementation: this.implementSetThreadResolved?.bind(this),
            params,
        });
    }
    /**
     * Adds or removes the current user's reaction. Doing what's already done is not an error. Only
     * supported when `getCapabilities()` has `ForgeCapability.SetReaction` set to `true`.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async setReaction(params: Readonly<SetReactionParams>) {
        await this.runSupported({
            capability: ForgeCapability.SetReaction,
            implementation: this.implementSetReaction?.bind(this),
            params,
        });
    }
    /**
     * Never retried. After an error, check `state` from {@link GitForge.getPullRequest}.
     *
     * `MergeMethod.FastForward` is only supported when `getCapabilities()` has
     * `ForgeCapability.FastForwardMerge` set to `true`, and `MergeMethod.Rebase` when it has
     * `ForgeCapability.RebaseMerge` set to `true`.
     *
     * On GitHub, `isAutoMerge` with `isBranchDeletedAfter` throws unless `getRepo()` has
     * `isBranchDeletedAfterMerge` set to `true`, since GitHub can only delete the branch after an
     * auto-merge through that repo setting. Check it first to avoid the error.
     *
     * @throws `MergeBlockedError` When the forge refuses the merge, such as for branch protection,
     *   a conflict, or a moved head.
     * @throws `UnsupportedForgeOperationError` When the method is `FastForward` or `Rebase` and the
     *   forge doesn't support it.
     */
    public async mergePullRequest(params: Readonly<MergePullRequestParams>) {
        if (
            params.method === MergeMethod.FastForward &&
            !(await this.getCapabilities())[ForgeCapability.FastForwardMerge]
        ) {
            throw new UnsupportedForgeOperationError({
                forgeType: this.forgeType,
                capability: ForgeCapability.FastForwardMerge,
            });
        } else if (
            params.method === MergeMethod.Rebase &&
            !(await this.getCapabilities())[ForgeCapability.RebaseMerge]
        ) {
            throw new UnsupportedForgeOperationError({
                forgeType: this.forgeType,
                capability: ForgeCapability.RebaseMerge,
            });
        } else {
            return await this.implementMergePullRequest(params);
        }
    }
    /**
     * The pull request that contains the commit, preferring a merged one, then an open one, then a
     * closed one. Resolves to `undefined` when none does.
     */
    public abstract findPullRequestForCommit(
        params: Readonly<FindPullRequestForCommitParams>,
    ): Promise<PullRequest | undefined>;
    /** Resolves to `undefined` when no release has the tag. Includes drafts. */
    public abstract getReleaseByTag(
        params: Readonly<GetReleaseByTagParams>,
    ): Promise<Release | undefined>;
    /**
     * Never retried. After an error, check {@link GitForge.getReleaseByTag}.
     *
     * @throws `UnsupportedForgeOperationError` When `isLatest`, `isDraft`, or `isPrerelease` is set
     *   and the forge doesn't support it.
     */
    public async createRelease(params: Readonly<CreateReleaseParams>) {
        await this.assertReleaseLatestSupported(params.isLatest);
        await this.assertReleaseDraftsSupported(params);
        return await this.implementCreateRelease(params);
    }
    /**
     * Never retried.
     *
     * @throws `UnsupportedForgeOperationError` When `isLatest`, `isDraft`, or `isPrerelease` is set
     *   and the forge doesn't support it.
     */
    public async updateRelease(params: Readonly<UpdateReleaseParams>) {
        await this.assertReleaseLatestSupported(params.isLatest);
        await this.assertReleaseDraftsSupported(params);
        return await this.implementUpdateRelease(params);
    }
    /**
     * Attaches a file to a release. Only supported when `getCapabilities()` has
     * `ForgeCapability.ReleaseAssets` set to `true`.
     *
     * Never retried. A forge may accept two files with the same name.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async uploadReleaseAsset(params: Readonly<UploadReleaseAssetParams>) {
        return await this.runSupported({
            capability: ForgeCapability.ReleaseAssets,
            implementation: this.implementUploadReleaseAsset?.bind(this),
            params,
        });
    }
    /**
     * CI runs, newest first. Only supported when `getCapabilities()` has `ForgeCapability.CiRuns`
     * set to `true`.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async listCiRuns(params: Readonly<ListCiRunsParams> = {}) {
        return await this.runSupported({
            capability: ForgeCapability.CiRuns,
            implementation: this.implementListCiRuns?.bind(this),
            params,
        });
    }
    /**
     * Every job in a CI run. Only supported when `getCapabilities()` has `ForgeCapability.CiRuns`
     * set to `true`.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async listCiJobs(params: Readonly<CiRunIdParams>) {
        return await this.runSupported({
            capability: ForgeCapability.CiRuns,
            implementation: this.implementListCiJobs?.bind(this),
            params,
        });
    }
    /**
     * Only supported when `getCapabilities()` has `ForgeCapability.DeleteCiRun` set to `true`.
     * Forges refuse to delete a run that hasn't finished.
     *
     * Never retried.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async deleteCiRun(params: Readonly<CiRunIdParams>) {
        await this.runSupported({
            capability: ForgeCapability.DeleteCiRun,
            implementation: this.implementDeleteCiRun?.bind(this),
            params,
        });
    }
    /**
     * Re-runs every failed job in a finished CI run. Only supported when `getCapabilities()` has
     * `ForgeCapability.RerunFailedJobs` set to `true`.
     *
     * Never retried.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async rerunFailedJobs(params: Readonly<CiRunIdParams>) {
        await this.runSupported({
            capability: ForgeCapability.RerunFailedJobs,
            implementation: this.implementRerunFailedJobs?.bind(this),
            params,
        });
    }
    /**
     * A CI job's full log as plain text. Only supported when `getCapabilities()` has
     * `ForgeCapability.CiJobLogs` set to `true`.
     *
     * @throws `UnsupportedForgeOperationError` When the forge doesn't support this.
     */
    public async getJobLog(params: Readonly<GetJobLogParams>) {
        return await this.runSupported({
            capability: ForgeCapability.CiJobLogs,
            implementation: this.implementGetJobLog?.bind(this),
            params,
        });
    }
    /**
     * Opens a pull request from a branch in this repo.
     *
     * Never retried. After an error, check {@link GitForge.getPullRequest} with the `headBranch`:
     * the forge may have created it anyway.
     */
    public abstract createPullRequest(
        params: Readonly<CreatePullRequestParams>,
    ): Promise<PullRequest>;
    /**
     * Every file the pull request changes. Stops at what the forge will list, which can be fewer
     * files than the pull request has; `isTruncated` is only `true` when `maxCount` cut it off.
     */
    public abstract listChangedFiles(
        params: Readonly<ListPullRequestItemsParams>,
    ): Promise<ListOutput<ChangedFile>>;
    /**
     * HTML for `text` rendered in this repo's context, so issue references, mentions, and similar
     * links resolve. Never sanitized by this package: sanitize before inserting it into a page.
     *
     * Gitea and Forgejo render with `Mode: gfm` and `Context` set to `owner/repo`.
     */
    public abstract renderMarkdown(params: Readonly<RenderMarkdownParams>): Promise<string>;
    /**
     * A file's contents at a ref. Works in browsers. Resolves to `undefined` when the path doesn't
     * exist at the ref, or is a directory or submodule.
     */
    public async getFileContents(
        params: Readonly<GetFileContentsParams>,
    ): Promise<FileContents | undefined> {
        const bytes = await this.implementGetFileContents(params);
        return bytes ? decodeFileContents(bytes) : undefined;
    }
    /**
     * Whether `url` is a pull request page on this forge's host, in the style this forge's type
     * uses. Pure: never touches the network. Use it to pick the forge for a pasted URL before
     * calling {@link GitForge.getPullRequest} with it.
     */
    public matchPullRequestUrl({url}: Readonly<MatchPullRequestUrlParams>) {
        const parsed = parsePullRequestUrl({
            url,
            knownHosts: {
                [this.host]: this.forgeType,
            },
        });

        if (!parsed || parsed.forgeType !== this.forgeType || parsed.repo.host !== this.host) {
            return undefined;
        }

        /**
         * Only GitLab's parsed owner includes the server's sub-path, since the parser can't tell
         * where its nested owner starts.
         */
        const {basePaths} = this.serverUrl;
        const ownerSegments = parsed.repo.owner.split('/');
        const isGitlab = this.forgeType === ForgeType.Gitlab;
        const isUnderBasePaths =
            !isGitlab || basePaths.every((basePath, index) => ownerSegments[index] === basePath);
        const owner = isGitlab
            ? ownerSegments.slice(basePaths.length).join('/')
            : parsed.repo.owner;

        return isUnderBasePaths && owner
            ? {
                  repo: {
                      ...parsed.repo,
                      owner,
                  },
                  pullRequestNumber: parsed.pullRequestNumber,
              }
            : undefined;
    }

    /** Resolves to `undefined` when no pull request matches. */
    public async getPullRequest({number, headBranch, url}: Readonly<GetPullRequestParams>) {
        if (url != undefined) {
            const match = this.matchPullRequestUrl({
                url,
            });
            const repo = this.requireRepo();

            if (!match) {
                throw new Error(
                    `'${url}' is not a ${this.forgeType} pull request URL on '${this.host}'.`,
                );
            } else if (
                isSameRepo({
                    first: match.repo,
                    second: repo,
                })
            ) {
                return await this.getPullRequestByNumber(match.pullRequestNumber);
            } else {
                throw new Error(
                    `'${url}' is in '${match.repo.owner}/${match.repo.name}', not this forge's '${repo.owner}/${repo.name}'. Use GitForge.forRepo first.`,
                );
            }
        } else if (number == undefined) {
            if (!headBranch) {
                throw new Error('getPullRequest needs a number, a non-empty headBranch, or a url.');
            }
            const {
                items: [openPullRequest],
            } = await this.listPullRequests({
                headBranch,
                state: PullRequestState.Open,
                maxCount: 1,
            });
            return (
                openPullRequest ||
                (
                    await this.listPullRequests({
                        headBranch,
                        maxCount: 1,
                    })
                ).items[0]
            );
        } else {
            return await this.getPullRequestByNumber(number);
        }
    }

    /**
     * Each reviewer's latest approval or change request, oldest first. Comment-only reviews are
     * skipped since they don't change whether a reviewer approved, and a reviewer whose latest
     * review was dismissed has no verdict.
     */
    public async getLatestVerdicts(params: Readonly<PullRequestNumberParams>) {
        return pickLatestVerdicts((await this.listReviews(params)).items);
    }

    /** The current user's pending review, or `undefined` when they have none. */
    public async getPendingReview(params: Readonly<PullRequestNumberParams>) {
        const [
            currentUser,
            {items},
        ] = await Promise.all([
            this.getCurrentUser(),
            this.listReviews(params),
        ]);

        return items.find((review) => {
            return (
                review.state === ReviewState.Pending &&
                review.author?.username === currentUser.username
            );
        });
    }

    /**
     * Decides {@link GitForge.getCapabilities}. Forges whose support depends on the server version,
     * such as Gitea and Forgejo, read `/version` here. Called once per {@link GitForge.forRepo}
     * family, then cached; called again only after it throws.
     */
    protected abstract resolveCapabilities(): MaybePromise<
        Readonly<Record<ForgeCapability, boolean>>
    >;
    /**
     * Builds the forge for {@link GitForge.forRepo}, which has already checked `repo.host`. Share
     * the credential and {@link GitForge.capabilitiesCache} with the new forge.
     */
    protected abstract createForRepo(repo: Readonly<RepoRef>): GitForge;
    /**
     * {@link GitForge.repo}, for implementing repo-scoped methods.
     *
     * @throws {@link RepoRequiredError} When this is a host-level forge.
     */
    protected requireRepo() {
        if (!this.repo) {
            throw new RepoRequiredError({
                forgeType: this.forgeType,
                host: this.host,
            });
        }
        return this.repo;
    }
    /**
     * Implements {@link GitForge.listPullRequests}. Set every field of each include selected in
     * `params.include`, even when its value is `undefined`. Fields that weren't selected may be set
     * too; they're removed before the caller sees them.
     */
    protected abstract implementListPullRequests(
        params: Readonly<ListPullRequestsParams>,
    ): Promise<ListOutput<PullRequestWithAnyIncludes>>;
    /**
     * Implements {@link GitForge.searchPullRequests}, filling includes the same way as
     * {@link GitForge.implementListPullRequests}.
     */
    protected abstract implementSearchPullRequests(
        params: Readonly<SearchPullRequestsParams>,
    ): Promise<SearchPullRequestsOutput<PullRequestWithAnyIncludes>>;
    /**
     * Implements {@link GitForge.listReviews}. Set `authorRole` when `params.include` selects it. It
     * may be set otherwise, and is removed before the caller sees it.
     */
    protected abstract implementListReviews(
        params: Readonly<ListAuthoredItemsParams>,
    ): Promise<ListOutput<ItemWithAnyIncludes<Review>>>;
    /** Implements {@link GitForge.getReview}, setting `authorRole` the same way. */
    protected abstract implementGetReview(
        params: Readonly<GetReviewParams>,
    ): Promise<ItemWithAnyIncludes<Review> | undefined>;
    /** Implements {@link GitForge.listReviewComments}, setting `authorRole` the same way. */
    protected abstract implementListReviewComments(
        params: Readonly<ListReviewCommentsParams>,
    ): Promise<ListOutput<ItemWithAnyIncludes<ReviewComment>>>;
    /** Implements {@link GitForge.listIssueComments}, setting `authorRole` the same way. */
    protected abstract implementListIssueComments(
        params: Readonly<ListAuthoredItemsParams>,
    ): Promise<ListOutput<ItemWithAnyIncludes<IssueComment>>>;
    /**
     * Implements {@link GitForge.listReviewThreads}. Set `authorRole` on each comment and `users` on
     * each reaction when `params.include` selects them.
     */
    protected abstract implementListReviewThreads(
        params: Readonly<ListReviewThreadsParams>,
    ): Promise<ListOutput<ReviewThreadWithAnyIncludes>>;
    /**
     * Implements {@link GitForge.getPullRequestDetails}. Fills {@link ItemInclude} fields on the pull
     * request, reviews, threads, and comments the same way as the list implementations.
     */
    protected abstract implementGetPullRequestDetails(
        params: Readonly<GetPullRequestDetailsParams>,
    ): Promise<PullRequestDetailsWithAnyIncludes | undefined>;
    /**
     * Implements {@link GitForge.createReview}. `params.comments` without a `line` only arrive when
     * `ForgeCapability.FileReviewComments` is `true`.
     */
    protected abstract implementCreateReview(params: Readonly<CreateReviewParams>): Promise<Review>;
    /**
     * Implements {@link GitForge.mergePullRequest}. `params.method` is only `FastForward` when
     * `ForgeCapability.FastForwardMerge` is `true`, and only `Rebase` when
     * `ForgeCapability.RebaseMerge` is `true`.
     */
    protected abstract implementMergePullRequest(
        params: Readonly<MergePullRequestParams>,
    ): Promise<MergePullRequestOutput>;
    /**
     * Implements {@link GitForge.getFileContents}: the file's raw bytes, or `undefined` when there
     * is no such file at the ref.
     */
    protected abstract implementGetFileContents(
        params: Readonly<GetFileContentsParams>,
    ): Promise<Uint8Array | undefined>;
    /** Resolves to `undefined` when the pull request doesn't exist. */
    protected abstract getPullRequestByNumber(
        pullRequestNumber: number,
    ): Promise<PullRequest | undefined>;
    /**
     * Implements {@link GitForge.addPendingReviewComments}. Leave it out when the forge can't, and
     * calls throw `UnsupportedForgeOperationError`.
     */
    protected implementAddPendingReviewComments?(
        params: Readonly<AddPendingReviewCommentsParams>,
    ): Promise<ReviewComment[]>;
    /**
     * Implements {@link GitForge.markFilesViewed}. Leave it out when the forge can't, and calls
     * throw `UnsupportedForgeOperationError`.
     */
    protected implementMarkFilesViewed?(params: Readonly<MarkFilesViewedParams>): Promise<{
        failedPaths: string[];
    }>;
    /**
     * Implements {@link GitForge.replyToThread}. Leave it out when the forge can't, and calls throw
     * `UnsupportedForgeOperationError`.
     */
    protected implementReplyToThread?(
        params: Readonly<ReplyToThreadParams>,
    ): Promise<PullRequestComment>;
    /**
     * Implements {@link GitForge.setThreadResolved}. Leave it out when the forge can't, and calls
     * throw `UnsupportedForgeOperationError`.
     */
    protected implementSetThreadResolved?(params: Readonly<SetThreadResolvedParams>): Promise<void>;
    /**
     * Implements {@link GitForge.setReaction}. Leave it out when the forge can't, and calls throw
     * `UnsupportedForgeOperationError`.
     */
    protected implementSetReaction?(params: Readonly<SetReactionParams>): Promise<void>;
    /**
     * Implements {@link GitForge.requestReviewers}. `params.teamSlugs` is only set when
     * `ForgeCapability.TeamReviewRequests` is `true`.
     */
    protected abstract implementRequestReviewers(
        params: Readonly<RequestReviewersParams>,
    ): Promise<void>;
    /** Implements {@link GitForge.createRelease}. */
    protected abstract implementCreateRelease(
        params: Readonly<CreateReleaseParams>,
    ): Promise<Release>;
    /** Implements {@link GitForge.updateRelease}. */
    protected abstract implementUpdateRelease(
        params: Readonly<UpdateReleaseParams>,
    ): Promise<Release>;
    /** Implements {@link GitForge.uploadReleaseAsset}. Omit when the forge doesn't support it. */
    protected implementUploadReleaseAsset?(
        params: Readonly<UploadReleaseAssetParams>,
    ): Promise<ReleaseAsset>;
    /** Implements {@link GitForge.listCiRuns}. Omit when the forge doesn't support it. */
    protected implementListCiRuns?(params: Readonly<ListCiRunsParams>): Promise<ListOutput<CiRun>>;
    /** Implements {@link GitForge.listCiJobs}. Omit when the forge doesn't support it. */
    protected implementListCiJobs?(params: Readonly<CiRunIdParams>): Promise<CiJob[]>;
    /** Implements {@link GitForge.deleteCiRun}. Omit when the forge doesn't support it. */
    protected implementDeleteCiRun?(params: Readonly<CiRunIdParams>): Promise<void>;
    /** Implements {@link GitForge.rerunFailedJobs}. Omit when the forge doesn't support it. */
    protected implementRerunFailedJobs?(params: Readonly<CiRunIdParams>): Promise<void>;
    /** Implements {@link GitForge.getJobLog}. Omit when the forge doesn't support it. */
    protected implementGetJobLog?(params: Readonly<GetJobLogParams>): Promise<string>;

    /**
     * Throws `UnsupportedForgeOperationError` when any comment has no `line` and the forge lacks
     * `ForgeCapability.FileReviewComments`.
     */
    protected async assertFileCommentsSupported(
        comments: ReadonlyArray<Readonly<{line?: number | undefined}>> | undefined,
    ) {
        if (
            comments?.some((comment) => comment.line == undefined) &&
            !(await this.getCapabilities())[ForgeCapability.FileReviewComments]
        ) {
            throw new UnsupportedForgeOperationError({
                forgeType: this.forgeType,
                capability: ForgeCapability.FileReviewComments,
            });
        }
    }

    /**
     * Throws `UnsupportedForgeOperationError` when `isLatest` is set and the forge lacks
     * `ForgeCapability.SetReleaseLatest`.
     */
    protected async assertReleaseLatestSupported(isLatest: boolean | undefined) {
        if (
            isLatest != undefined &&
            !(await this.getCapabilities())[ForgeCapability.SetReleaseLatest]
        ) {
            throw new UnsupportedForgeOperationError({
                forgeType: this.forgeType,
                capability: ForgeCapability.SetReleaseLatest,
            });
        }
    }
    /**
     * Throws `UnsupportedForgeOperationError` when `isDraft` or `isPrerelease` is `true` and the
     * forge lacks `ForgeCapability.ReleaseDraftsAndPrereleases`.
     */
    protected async assertReleaseDraftsSupported({
        isDraft,
        isPrerelease,
    }: Readonly<Pick<CreateReleaseParams, 'isDraft' | 'isPrerelease'>>) {
        if (
            (isDraft || isPrerelease) &&
            !(await this.getCapabilities())[ForgeCapability.ReleaseDraftsAndPrereleases]
        ) {
            throw new UnsupportedForgeOperationError({
                forgeType: this.forgeType,
                capability: ForgeCapability.ReleaseDraftsAndPrereleases,
            });
        }
    }
    /**
     * Runs `implementation` for an optional operation, or throws `UnsupportedForgeOperationError`
     * when the forge lacks it or {@link GitForge.getCapabilities} turns it off.
     */
    protected async runSupported<Params, Output>({
        capability,
        implementation,
        params,
    }: Readonly<{
        capability: ForgeCapability;
        implementation: ((params: Params) => Promise<Output>) | undefined;
        params: Params;
    }>) {
        if (!(await this.getCapabilities())[capability] || !implementation) {
            throw new UnsupportedForgeOperationError({
                forgeType: this.forgeType,
                capability,
            });
        }
        return await implementation(params);
    }
}

/**
 * Output from {@link GitForge.checkAuth}.
 *
 * @category Internal
 */
export type CheckAuthOutput = RequireExactlyOne<{
    user: ForgeUser;
    authError: ForgeAuthError;
}>;

/**
 * Whether a {@link GitForge} member works without a repo.
 *
 * @category Internal
 */
export enum ForgeScope {
    /** Works on a host-level forge. */
    Host = 'host',
    /** Throws `RepoRequiredError` on a host-level forge. */
    Repo = 'repo',
}

/**
 * The {@link ForgeScope} of every public {@link GitForge} member. {@link HostGitForge} is derived from
 * this, so a new member must pick one.
 *
 * @category Internal
 */
export const gitForgeMemberScopes = {
    forgeType: ForgeScope.Host,
    host: ForgeScope.Host,
    repo: ForgeScope.Host,
    terms: ForgeScope.Host,
    links: ForgeScope.Repo,
    serverUrl: ForgeScope.Host,
    getCapabilities: ForgeScope.Host,
    getCurrentUser: ForgeScope.Host,
    checkAuth: ForgeScope.Host,
    getRateLimit: ForgeScope.Host,
    getRepo: ForgeScope.Repo,
    forRepo: ForgeScope.Host,
    listPullRequests: ForgeScope.Repo,
    searchPullRequests: ForgeScope.Host,
    listReviews: ForgeScope.Repo,
    getReview: ForgeScope.Repo,
    listReviewComments: ForgeScope.Repo,
    listIssueComments: ForgeScope.Repo,
    createReview: ForgeScope.Repo,
    addPendingReviewComments: ForgeScope.Repo,
    submitPendingReview: ForgeScope.Repo,
    createIssueComment: ForgeScope.Repo,
    updatePullRequest: ForgeScope.Repo,
    addAssignees: ForgeScope.Repo,
    requestReviewers: ForgeScope.Repo,
    markFilesViewed: ForgeScope.Repo,
    getPullRequestDetails: ForgeScope.Repo,
    listReviewThreads: ForgeScope.Repo,
    replyToThread: ForgeScope.Repo,
    setThreadResolved: ForgeScope.Repo,
    setReaction: ForgeScope.Repo,
    mergePullRequest: ForgeScope.Repo,
    findPullRequestForCommit: ForgeScope.Repo,
    getReleaseByTag: ForgeScope.Repo,
    createRelease: ForgeScope.Repo,
    updateRelease: ForgeScope.Repo,
    uploadReleaseAsset: ForgeScope.Repo,
    listCiRuns: ForgeScope.Repo,
    listCiJobs: ForgeScope.Repo,
    deleteCiRun: ForgeScope.Repo,
    rerunFailedJobs: ForgeScope.Repo,
    getJobLog: ForgeScope.Repo,
    createPullRequest: ForgeScope.Repo,
    listChangedFiles: ForgeScope.Repo,
    renderMarkdown: ForgeScope.Repo,
    getFileContents: ForgeScope.Repo,
    matchPullRequestUrl: ForgeScope.Host,
    getPullRequest: ForgeScope.Repo,
    getLatestVerdicts: ForgeScope.Repo,
    getPendingReview: ForgeScope.Repo,
} as const satisfies Record<keyof GitForge, ForgeScope>;

/**
 * Names of the {@link GitForge} members that work without a repo.
 *
 * @category Internal
 */
export type HostMemberName = {
    [MemberName in keyof typeof gitForgeMemberScopes]: (typeof gitForgeMemberScopes)[MemberName] extends ForgeScope.Host
        ? MemberName
        : never;
}[keyof typeof gitForgeMemberScopes];

/**
 * A forge with no repo, such as from `createForge` without `repo`. Only exposes the members that
 * work without one; get the rest from {@link GitForge.forRepo}.
 *
 * @category Internal
 */
export type HostGitForge<Forge extends GitForge = GitForge> = Pick<Forge, HostMemberName> & {
    readonly repo: undefined;
};

/**
 * A forge bound to a repo, so every member works.
 *
 * @category Internal
 */
export type RepoGitForge<Forge extends GitForge = GitForge> = Forge & {
    readonly repo: Readonly<RepoRef>;
};
