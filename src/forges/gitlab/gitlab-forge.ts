// cspell:words commitish unapproved iids

import {assertWrap, check} from '@augment-vir/assert';
import {
    arrayToObject,
    awaitedBlockingMap,
    HttpMethod,
    HttpStatus,
    mapObjectValuesSync,
    removeDuplicates,
    toMaybeNumber,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {
    convertDuration,
    createUtcFullDate,
    getNowInUtcTimezone,
    toTimestamp,
    toUtcIsoString,
} from 'date-vir';
import {
    assertWrapValidShape,
    defineShape,
    intersectShape,
    nullableShape,
    optionalShape,
    unknownShape,
    type Shape,
} from 'object-shape-tester';
import {buildUrl} from 'url-vir';
import {AuthorRole, type AuthorRoleFields} from '../../data/author-role.js';
import {summarizeChecks} from '../../data/check-summary.js';
import {ForgeCapability} from '../../data/forge-capability.js';
import {ForgeType} from '../../data/forge-type.js';
import {type ForgeUser} from '../../data/forge-user.js';
import {ItemInclude, type ReviewThreadWithAnyIncludes} from '../../data/item-include.js';
import {MergeMethod} from '../../data/merge-method.js';
import {type PullRequestDetailsWithAnyIncludes} from '../../data/pull-request-details.js';
import {
    PullRequestInclude,
    type FullPullRequest,
    type PullRequestIncludeSelection,
    type PullRequestWithAnyIncludes,
} from '../../data/pull-request-include.js';
import {PullRequestSort} from '../../data/pull-request.js';
import {type RateLimit} from '../../data/rate-limit.js';
import {type RepoRef} from '../../data/repo-ref.js';
import {type Repo} from '../../data/repo.js';
import {type ReviewRequest} from '../../data/review-request.js';
import {type PullRequestComment} from '../../data/review-thread.js';
import {
    pickLatestVerdicts,
    ReviewState,
    type NewReviewComment,
    type Review,
    type ReviewVerdict,
} from '../../data/review.js';
import {ApprovalRefusedError} from '../../errors/approval-refused.error.js';
import {ForgeAuthError} from '../../errors/forge-auth.error.js';
import {ForgeHttpError} from '../../errors/forge-http.error.js';
import {
    GitlabGraphqlError,
    gitlabGraphqlErrorEntryShape,
} from '../../errors/gitlab-graphql.error.js';
import {MergeBlockedError} from '../../errors/merge-blocked.error.js';
import {addAuthorRole} from '../../forge/author-role-cache.js';
import {filterPullRequests} from '../../forge/filter-pull-requests.js';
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
    type MergePullRequestOutput,
    type MergePullRequestParams,
    type PullRequestNumberParams,
    type RenderMarkdownParams,
    type ReplyToThreadParams,
    type RequestReviewersParams,
    type SearchPullRequestsParams,
    type SetReactionParams,
    type SetThreadResolvedParams,
    type SubmitPendingReviewParams,
    type UpdatePullRequestParams,
    type UpdateReleaseParams,
} from '../../forge/git-forge.js';
import {pickPullRequestForCommit} from '../../forge/pick-pull-request-for-commit.js';
import {RestGitForge, type ForgeRestParams} from '../../forge/rest-git-forge.js';
import {collectPages, truncateItems} from '../../http/collect-pages.js';
import {
    createMergeBlockedError,
    hasHttpStatus,
    isNotFound,
    undefinedIfNotFound,
} from '../../http/forge-error-helpers.js';
import {forgeRequest} from '../../http/forge-request.js';
import {createGraphqlResponseShape} from '../../http/graphql-response.js';
import {mapConcurrently} from '../../http/map-concurrently.js';
import {isSameRepo} from '../../repo/is-same-repo.js';
import {gitlabChangedFileShape, mapGitlabChangedFile} from './gitlab-changed-file.js';
import {gitlabPipelineShape, mapGitlabCiJob, mapGitlabPipeline} from './gitlab-ci.js';
import {
    createGitlabIncludeQuery,
    findGitlabFailedChecks,
    findGitlabIncludeParts,
    findGitlabMarkedReadyAt,
    gitlabIncludeBatchSize,
    GitlabIncludePart,
    gitlabIncludeProjectShape,
    isGitlabMissingApprovalFieldsError,
    isGitlabReadyNote,
    mapGitlabDiffStats,
    mapGitlabIncludeJobs,
    mapGitlabRestApprovalFields,
    mapGitlabReviewGate,
    mapGitlabThreadCounts,
    packGitlabIncludeBatches,
    parseGitlabGlobalId,
    type GitlabIncludeNode,
} from './gitlab-include.js';
import {
    gitlabJobShape,
    gitlabLabelShape,
    gitlabListedMergeRequestShape,
    gitlabMergeRequestDetailsShape,
    gitlabMergeRequestShape,
    GitlabMergeRequestState,
    gitlabMergeRequestStateFilters,
    gitlabSingleMergeRequestShape,
    gitlabUserShape,
    mapGitlabJobs,
    mapGitlabMergeRequest,
    mapGitlabMergeRequestState,
    mapGitlabMergeStatus,
    mapGitlabUser,
    parseGitlabReferenceProjectPath,
    parseGitlabReferenceRepo,
} from './gitlab-merge-request.js';
import {gitlabReleaseShape, mapGitlabRelease} from './gitlab-release.js';
import {
    filterGitlabComments,
    gitlabAwardEmojiShape,
    gitlabDiscussionShape,
    gitlabEmojiNames,
    gitlabNoteShape,
    isGitlabThread,
    mapGitlabNote,
    mapGitlabReactions,
    mapGitlabReviewThreads,
    mapGitlabThreadComment,
    type GitlabDiscussionWithReactions,
} from './gitlab-review-thread.js';
import {
    addGitlabReviewRequestDetails,
    createGitlabDraftNoteInput,
    createGitlabReviewId,
    gitlabApprovalsShape,
    gitlabDiffFileShape,
    gitlabDiffVersionShape,
    gitlabDraftNoteShape,
    gitlabGraphqlUserShape,
    gitlabPendingReviewId,
    gitlabReviewerShape,
    gitlabReviewerStates,
    gitlabSystemNoteShape,
    gitlabVerdictReviewStates,
    hasGraphqlReviewerReviewed,
    isGitlabFileDraftNote,
    isGitlabReviewRequestNote,
    mapGitlabDraftNote,
    mapGitlabGraphqlReviewRequests,
    mapGitlabGraphqlReviews,
    mapGitlabGraphqlUser,
    mapGitlabReviewRequests,
    mapGitlabReviews,
    mapGitlabViewerReviewStatus,
    needsGitlabActivityNotes,
} from './gitlab-review.js';

/** GitLab's maximum `per_page`. */
const pageSize = 100;
const emptySearch = {
    items: [],
    isTruncated: false,
};

/** How many reads are sent at once when GitLab has no bulk endpoint. */
const maxConcurrentRequests = 5;

enum GitlabMergeRequestOrder {
    CreatedAt = 'created_at',
    UpdatedAt = 'updated_at',
}

enum GitlabSortDirection {
    Ascending = 'asc',
    Descending = 'desc',
}

const sortDirectionSigns: Readonly<Record<GitlabSortDirection, number>> = {
    [GitlabSortDirection.Ascending]: 1,
    [GitlabSortDirection.Descending]: -1,
};

const gitlabSorts: Readonly<
    Record<
        PullRequestSort,
        {
            orderBy: GitlabMergeRequestOrder;
            sort: GitlabSortDirection;
        }
    >
> = {
    [PullRequestSort.CreatedAscending]: {
        orderBy: GitlabMergeRequestOrder.CreatedAt,
        sort: GitlabSortDirection.Ascending,
    },
    [PullRequestSort.CreatedDescending]: {
        orderBy: GitlabMergeRequestOrder.CreatedAt,
        sort: GitlabSortDirection.Descending,
    },
    [PullRequestSort.UpdatedAscending]: {
        orderBy: GitlabMergeRequestOrder.UpdatedAt,
        sort: GitlabSortDirection.Ascending,
    },
    [PullRequestSort.UpdatedDescending]: {
        orderBy: GitlabMergeRequestOrder.UpdatedAt,
        sort: GitlabSortDirection.Descending,
    },
};

/** Whether each {@link MergeMethod} squashes. `undefined` for one GitLab can't pick per merge. */
const mergeMethodSquashes: Readonly<Record<MergeMethod, boolean | undefined>> = {
    [MergeMethod.Merge]: false,
    [MergeMethod.Squash]: true,
    [MergeMethod.Rebase]: undefined,
    [MergeMethod.FastForward]: false,
};

/** A GitLab project's `squash_option` setting. */
enum GitlabSquashOption {
    Never = 'never',
    Always = 'always',
    DefaultOn = 'default_on',
    DefaultOff = 'default_off',
}

/** Whether each setting forces squashing on or off, overriding the merge request's own choice. */
const forcedSquashes: Readonly<Record<GitlabSquashOption, boolean | undefined>> = {
    [GitlabSquashOption.Never]: false,
    [GitlabSquashOption.Always]: true,
    [GitlabSquashOption.DefaultOn]: undefined,
    [GitlabSquashOption.DefaultOff]: undefined,
};

const mergeRequestPageShape = defineShape([
    gitlabMergeRequestShape,
]);
const listedMergeRequestPageShape = defineShape([
    gitlabListedMergeRequestShape,
]);
const mergeRequestLabelsPageShape = defineShape([
    {
        labels: [
            gitlabLabelShape,
        ],
    },
]);
const reviewerListShape = defineShape([
    gitlabReviewerShape,
]);
const draftNotePageShape = defineShape([
    gitlabDraftNoteShape,
]);
const discussionPageShape = defineShape([
    gitlabDiscussionShape,
]);
const awardEmojiPageShape = defineShape([
    gitlabAwardEmojiShape,
]);
const activityNotePageShape = defineShape([
    gitlabSystemNoteShape,
]);
const projectSquashShape = defineShape({
    squash_option: '',
    /** `merge`, `rebase_merge`, or `ff`. */
    merge_method: optionalShape('', {
        alsoUndefined: true,
    }),
});
const projectPathShape = defineShape({
    path: '',
    namespace: {
        full_path: '',
    },
});
const projectShape = intersectShape(projectSquashShape, {
    /** `null` for a project with no commits. */
    default_branch: nullableShape(''),
    web_url: '',
    archived: false,
    visibility: '',
    /** `null` on versions that predate the setting. */
    remove_source_branch_after_merge: nullableShape(false),
    /** The group or user that owns the project. */
    namespace: {
        full_path: '',
        name: '',
        /** Relative to the host for groups. `null` without an avatar. */
        avatar_url: nullableShape(''),
        web_url: '',
    },
});
const mergeRequestUsersShape = defineShape({
    assignees: [
        {
            id: 0,
        },
    ],
    reviewers: [
        {
            id: 0,
        },
    ],
});
const graphqlResponseShape = createGraphqlResponseShape(gitlabGraphqlErrorEntryShape);

const noteAwardsQuery = `
    query ($fullPath: ID!, $iid: String!, $after: String) {
        project(fullPath: $fullPath) {
            mergeRequest(iid: $iid) {
                discussions(first: ${pageSize}, after: $after) {
                    pageInfo {
                        hasNextPage
                        endCursor
                    }
                    nodes {
                        notes(first: ${pageSize}) {
                            pageInfo {
                                hasNextPage
                            }
                            nodes {
                                id
                                awardEmoji(first: ${pageSize}) {
                                    pageInfo {
                                        hasNextPage
                                    }
                                    nodes {
                                        name
                                        user {
                                            username
                                            name
                                            avatarUrl
                                            webUrl
                                            bot
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
`;

const noteAwardsResponseShape = defineShape({
    project: nullableShape({
        mergeRequest: nullableShape({
            discussions: {
                pageInfo: {
                    hasNextPage: false,
                    endCursor: nullableShape(''),
                },
                nodes: [
                    {
                        notes: {
                            pageInfo: {
                                hasNextPage: false,
                            },
                            nodes: [
                                {
                                    id: '',
                                    awardEmoji: {
                                        pageInfo: {
                                            hasNextPage: false,
                                        },
                                        nodes: [
                                            {
                                                name: '',
                                                user: gitlabGraphqlUserShape,
                                            },
                                        ],
                                    },
                                },
                            ],
                        },
                    },
                ],
            },
        }),
    }),
});
/**
 * GitLab answers 405 when the merge request can't be merged yet, 409 when the head moved past
 * `sha`, and 422 when the branch can't be merged, such as for a conflict.
 */
const mergeBlockedReasons: Readonly<Partial<Record<number, string>>> = {
    [HttpStatus.MethodNotAllowed]: "it can't be merged yet",
    [HttpStatus.Conflict]: 'its head moved past `expectedHeadSha`',
    [HttpStatus.UnprocessableContent]: "its branch can't be merged, such as for a conflict",
};

/** GitLab's `access_level` for a project's owner. */
const gitlabOwnerAccessLevel = 50;

const requestNotePageShape = defineShape([
    gitlabSystemNoteShape,
]);

const gitlabDraftTitlePrefix = 'Draft: ';

const diffPageShape = defineShape([
    gitlabChangedFileShape,
]);

const diffStatsQuery = `
    query ($fullPath: ID!, $iid: String!) {
        project(fullPath: $fullPath) {
            mergeRequest(iid: $iid) {
                diffStats {
                    path
                    additions
                    deletions
                }
            }
        }
    }
`;

const diffStatsResponseShape = defineShape({
    project: nullableShape({
        mergeRequest: nullableShape({
            diffStats: nullableShape([
                {
                    path: '',
                    additions: 0,
                    deletions: 0,
                },
            ]),
        }),
    }),
});

const mergedStateShape = defineShape({
    state: optionalShape('', {
        alsoUndefined: true,
    }),
});

const projectMemberShape = defineShape({
    access_level: 0,
});

/** Level 0 is "no access". Anything below owner is a member, since GitLab has no collaborators. */
function mapGitlabAccessLevel(accessLevel: number) {
    return accessLevel >= gitlabOwnerAccessLevel
        ? AuthorRole.Owner
        : accessLevel > 0
          ? AuthorRole.Member
          : AuthorRole.None;
}

function addThreadAuthorRoles({
    threads,
    roles,
}: Readonly<{
    threads: ReadonlyArray<Readonly<ReviewThreadWithAnyIncludes>>;
    roles: Readonly<Record<string, AuthorRole | undefined>>;
}>): ReviewThreadWithAnyIncludes[] {
    return threads.map((thread) => {
        return {
            ...thread,
            comments: thread.comments.map((comment) => {
                return addAuthorRole({
                    item: comment,
                    roles,
                });
            }),
        };
    });
}

function findReactions({
    awardsByNoteId,
    noteId,
    viewerUsername,
}: Readonly<{
    awardsByNoteId: Readonly<
        Partial<Record<number, ReadonlyArray<Readonly<{name: string; user: Readonly<ForgeUser>}>>>>
    >;
    noteId: number;
    viewerUsername: string;
}>) {
    return mapGitlabReactions(awardsByNoteId[noteId] || [], viewerUsername);
}

/**
 * Maps `inputs` a batch at a time, in order, until `neededCount` outputs pass `isKept`.
 *
 * The return type is annotated because recursion prevents inferring it.
 */
async function mapInBatchesUntil<Input, Output>({
    inputs,
    neededCount,
    countBatch,
    mapBatch,
    isKept,
}: Readonly<{
    inputs: ReadonlyArray<Input>;
    neededCount: number;
    /** How many of the remaining inputs go in the next batch. */
    countBatch: (remainingInputs: ReadonlyArray<Input>) => number;
    mapBatch: (batch: ReadonlyArray<Input>) => Promise<Output[]>;
    isKept: (output: Output) => boolean;
}>): Promise<Output[]> {
    if (!inputs.length || neededCount <= 0) {
        return [];
    }

    const batchSize = countBatch(inputs);
    const kept = (await mapBatch(inputs.slice(0, batchSize))).filter(isKept);

    return [
        ...kept,
        ...(await mapInBatchesUntil({
            inputs: inputs.slice(batchSize),
            neededCount: neededCount - kept.length,
            countBatch,
            mapBatch,
            isKept,
        })),
    ];
}

/** The `group/subgroup/project` path of a repo. */
function joinRepoPath({owner, name}: Readonly<Pick<RepoRef, 'owner' | 'name'>>) {
    return `${owner}/${name}`;
}

/** The `group/subgroup/project` path of a merge request's project. */
function findProjectPath(
    mergeRequest: Readonly<Pick<typeof gitlabMergeRequestShape.runtimeType, 'references'>>,
) {
    return parseGitlabReferenceProjectPath(mergeRequest.references.full);
}

/** Throws when GitLab saved the merge request without some of the users it was just given. */
function assertUsersSaved({
    usernames,
    userIds,
    savedIds,
    pullRequestNumber,
    listName,
}: Readonly<{
    usernames: ReadonlyArray<string>;
    userIds: ReadonlyArray<number>;
    savedIds: ReadonlyArray<number>;
    pullRequestNumber: number;
    listName: string;
}>) {
    const droppedUsernames = usernames.filter((username, index) => {
        return !savedIds.includes(assertWrap.isDefined(userIds[index]));
    });

    if (droppedUsernames.length) {
        throw new Error(
            `GitLab didn't add ${droppedUsernames.join(', ')} to the ${listName} of merge request !${pullRequestNumber}. GitLab may keep only the first of several, such as on its Free tier.`,
        );
    }
}

/**
 * Reads GitLab's `RateLimit-*` headers, which some endpoints, such as projects and users, leave
 * out.
 */
function readRateLimitHeaders(headers: Readonly<Headers>): RateLimit | undefined {
    const limit = toMaybeNumber(headers.get('ratelimit-limit') || undefined);
    const remaining = toMaybeNumber(headers.get('ratelimit-remaining') || undefined);
    const resetEpochSeconds = toMaybeNumber(headers.get('ratelimit-reset') || undefined);

    if (limit == undefined || remaining == undefined) {
        return undefined;
    }

    return {
        limit,
        remaining,
        resetAt:
            resetEpochSeconds == undefined
                ? undefined
                : createUtcFullDate(
                      convertDuration(
                          {
                              seconds: resetEpochSeconds,
                          },
                          {
                              milliseconds: true,
                          },
                      ).milliseconds,
                  ),
    };
}

/** The project's `merge_method` setting that makes every merge a fast-forward. */
const fastForwardProjectMergeMethod = 'ff';

/**
 * Whether the project's squash setting lets `mergePullRequest` use each {@link MergeMethod}.
 * {@link MergeMethod.FastForward} also needs the project's merge method to be fast-forward.
 */
function findAllowedMergeMethods({
    squashOption,
    mergeMethod,
}: Readonly<{
    squashOption: string;
    mergeMethod: string | undefined;
}>) {
    const forcedSquash = check.isEnumValue(squashOption, GitlabSquashOption)
        ? forcedSquashes[squashOption]
        : undefined;

    return mapObjectValuesSync(mergeMethodSquashes, (method, isSquash) => {
        return (
            isSquash != undefined &&
            (forcedSquash == undefined || forcedSquash === isSquash) &&
            (method !== MergeMethod.FastForward || mergeMethod === fastForwardProjectMergeMethod)
        );
    });
}

/**
 * {@link GitForge} for GitLab, such as gitlab.com or a self-hosted server. Merge requests are pull
 * requests, and their `iid` is the pull request number. Nested groups go in the repo's `owner`,
 * such as `group/subgroup`.
 *
 * GitLab has no review objects, so reviews are built from what it does have:
 *
 * - Each approval is an approved review. Each reviewer whose state is "reviewed", "requested
 *   changes", or "unapproved" is a commented, changes requested, or dismissed review. Their
 *   `submittedAt` is the reviewer's latest system note for that state, such as "requested changes",
 *   or when they were added if it has none. Commenting or requesting changes as someone who isn't a
 *   reviewer leaves no review.
 * - The current user's draft notes are their pending review, and the drafts that aren't on a file are
 *   its body. `listReviewComments` only has comments for the pending review.
 * - `createReview` and `addPendingReviewComments` need `commitSha` to be a commit that was the merge
 *   request's head after some push, since GitLab places comments on a diff version.
 *
 * Other gaps:
 *
 * - `markFilesViewed` isn't supported, and `requestReviewers` can't request teams.
 * - `mergePullRequest` can't rebase: the project's merge method setting decides between a merge
 *   commit and a fast-forward. It throws a {@link MergeBlockedError} when the project's squash
 *   setting forbids the requested method.
 * - Releases have no drafts or prereleases, and their id is their tag name.
 * - The single merge request endpoint only names labels, so reading one merge request costs a second
 *   request when it has labels, and a third when it's from a fork, to find the fork's path.
 *   `findPullRequestForCommit` and `updatePullRequest` read it that way too.
 * - Checks are the head pipeline's jobs, without external commit statuses, and never report
 *   `isRequired`.
 * - Review threads have no `diffHunk`, and `isOutdated` means the head moved since the thread's first
 *   comment, even if its lines didn't change.
 * - `searchPullRequests` reports no `rateLimit`, and `getRateLimit` reports the budget from the last
 *   response that had GitLab's rate limit headers. `isInvolved` only covers authored, assigned, and
 *   reviewer merge requests. `isReviewRequested` fetches every match before filtering out reviewers
 *   who already reviewed, and on `listPullRequests` it matches every reviewer.
 * - `searchPullRequests` filters:
 *
 *   - `isAuthored`, `isDraft`, `isArchivedExcluded`, `not.isAuthored`, and `not.isAssigned` are query
 *       parameters. `isDraft` uses `wip`, since `draft=false` doesn't filter on gitlab.com.
 *   - `hasAssignees` is a query parameter unless `isAssigned` or `isInvolved` is also set, which GitLab
 *       can't combine with it, so it filters each page of results instead.
 *   - `isRequestedDirectly` is the same as `isReviewRequested`, since GitLab has no team review
 *       requests.
 *   - `isReviewedByViewer` matches merge requests where the current user is a reviewer whose state is
 *       reviewed, changes requested, approved, or unapproved, or where they approved without being
 *       a reviewer. That's two searches, one by `reviewer_username` and one by
 *       `approved_by_usernames`. The reviewer states come from one GraphQL request per project
 *       group of matches, and every match is fetched first. A review left as a non-reviewer isn't a
 *       review on GitLab, so it doesn't match.
 *   - `not.isReviewRequested` can't use `not[reviewer_username]`, which would also leave out reviewers
 *       who already reviewed. It fetches every match and reads their reviewer states instead, so
 *       pair it with a narrower filter.
 *   - `repos` searches each repo through its own project endpoint, one request per repo per page, and
 *       merges the results in sort order. A repo that doesn't exist matches nothing.
 *       `isArchivedExcluded` with `repos` adds one project request per repo.
 *   - `excludedRepos` filters each page of results, so a search that leaves out many repos reads more
 *       pages to fill `maxCount`.
 * - `listPullRequests` and `searchPullRequests` read every {@link PullRequestInclude} except
 *   {@link PullRequestInclude.ReadyAt} with one GraphQL query per page of results, so selecting
 *   includes makes `listPullRequests` pages smaller. {@link PullRequestInclude.ReadyAt} reads each
 *   merge request's activity notes, newest first, and parses GitLab's English "marked this merge
 *   request as ready" text, so it costs at least one request per merge request.
 * - {@link PullRequestInclude.Reviews} fails on GitLab Community Edition, whose GraphQL API has no
 *   approval fields. On GitLab Free, `reviewGate` always says no reviews are required, since Free
 *   has no approval rules.
 *
 * @category Main
 */
export class GitlabForge extends RestGitForge {
    public readonly forgeType = ForgeType.Gitlab;

    /**
     * Reviews depend on the current user, so it's looked up once and reused. Shared with the forges
     * from `forRepo`, since the user is per token.
     */
    protected readonly currentUserCache: {
        user: ForgeUser | undefined;
    } = {
        user: undefined,
    };
    /**
     * The budget from the last response with rate limit headers. Shared with the forges from
     * `forRepo`, since the budget is per user.
     */
    protected readonly rateLimitCache: {
        latest: RateLimit | undefined;
    } = {
        latest: undefined,
    };

    /**
     * Whether the server's GraphQL has approval fields, which GitLab Community Edition lacks.
     * `undefined` until the first include query that asks for them. Shared with the forges from
     * `forRepo`, since it depends on the server.
     */
    protected readonly approvalFieldsCache: {
        isInGraphql: boolean | undefined;
    } = {
        isInGraphql: undefined,
    };

    protected readonly restPathPrefix = [
        'api',
        'v4',
    ];

    constructor(params: Readonly<GitForgeParams>) {
        super(params, ForgeType.Gitlab);
    }

    /** Never sends a request. */
    public override async getRateLimit() {
        return await Promise.resolve(this.rateLimitCache.latest);
    }

    /** GitLab sets one merge method per project, so {@link MergeMethod.Rebase} is never allowed. */
    public override async getRepo() {
        const project = await this.rest({
            method: HttpMethod.Get,
            paths: this.projectPaths(this.requireRepo()),
            responseShape: projectShape,
            isRetryable: true,
        });

        return {
            defaultBranch: project.default_branch || undefined,
            webUrl: project.web_url,
            isArchived: project.archived,
            isPrivate: project.visibility !== 'public',
            isBranchDeletedAfterMerge: !!project.remove_source_branch_after_merge,
            owner: {
                username: project.namespace.full_path,
                displayName: project.namespace.name,
                avatarUrl: project.namespace.avatar_url
                    ? new URL(project.namespace.avatar_url, this.apiOrigin).href
                    : '',
                profileUrl: project.namespace.web_url,
                isBot: false,
            },
            allowedMergeMethods: findAllowedMergeMethods({
                squashOption: project.squash_option,
                mergeMethod: project.merge_method,
            }),
        } satisfies Repo;
    }

    public override async getCurrentUser() {
        this.currentUserCache.user ||= mapGitlabUser(
            await this.rest({
                method: HttpMethod.Get,
                paths: [
                    'user',
                ],
                responseShape: gitlabUserShape,
                isRetryable: true,
            }),
        );
        return this.currentUserCache.user;
    }

    protected override async getPullRequestByNumber(pullRequestNumber: number) {
        const mergeRequest = await undefinedIfNotFound(
            this.fetchMergeRequest(this.requireRepo(), pullRequestNumber),
        );
        return mergeRequest && (await this.mapSingleMergeRequest(mergeRequest));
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
        const reviewerUsername = isReviewRequested
            ? (await this.getCurrentUser()).username
            : undefined;

        const {items, isTruncated} = await this.collectRestPages({
            maxCount,
            /** Pages fit in one include query each. */
            maxPageSize: findGitlabIncludeParts({
                selection: include,
                needsReviewers: false,
            }).length
                ? gitlabIncludeBatchSize
                : pageSize,
            /** `source_branch` also matches forks' branches with the same name. */
            isWanted: headBranch
                ? (mergeRequest: Readonly<typeof gitlabListedMergeRequestShape.runtimeType>) => {
                      return mergeRequest.source_project_id === mergeRequest.target_project_id;
                  }
                : undefined,
            fetchRawPage: async (pageSearch) => {
                return await this.request({
                    method: HttpMethod.Get,
                    paths: [
                        ...this.projectPaths(this.requireRepo()),
                        'merge_requests',
                    ],
                    search: {
                        state: state ? gitlabMergeRequestStateFilters[state] : 'all',
                        source_branch: headBranch,
                        target_branch: baseBranch,
                        reviewer_username: reviewerUsername,
                        order_by: gitlabSorts[sort].orderBy,
                        sort: gitlabSorts[sort].sort,
                        with_labels_details: true,
                        ...pageSearch,
                    },
                    responseShape: listedMergeRequestPageShape,
                    isRetryable: true,
                });
            },
        });

        return {
            items: (
                await this.addIncludes({
                    mergeRequests: items,
                    include,
                    ignoredCheckNames,
                    needsReviewers: false,
                })
            ).map(({pullRequest}) => pullRequest),
            isTruncated,
        };
    }

    protected override async implementSearchPullRequests({
        state,
        isReviewRequested,
        isRequestedDirectly,
        isReviewedByViewer,
        isInvolved,
        isAssigned,
        isAuthored,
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
    }: Readonly<SearchPullRequestsParams>) {
        const viewer = await this.getCurrentUser();
        /** GitLab can't request a team's review, so every request is a direct one. */
        const isRequested = isReviewRequested || isRequestedDirectly;
        /**
         * `reviewer_username` still matches reviewers who already reviewed, and no query matches
         * "has reviewed", so these filters read each match's reviewer states, which needs every
         * match.
         */
        const needsReviewers = !!(isRequested || isReviewedByViewer || not?.isReviewRequested);
        /** `assignee_id` is mutually exclusive with the `assignee_username` that these send. */
        const isAssigneeCountQueried = hasAssignees != undefined && !isAssigned && !isInvolved;
        const baseFilters = {
            author_username: isAuthored ? viewer.username : undefined,
            assignee_username: isAssigned ? viewer.username : undefined,
            reviewer_username: isRequested ? viewer.username : undefined,
            assignee_id: isAssigneeCountQueried ? (hasAssignees ? 'Any' : 'None') : undefined,
            /** `draft=false` doesn't filter on gitlab.com, but `wip=no` does. */
            wip: isDraft == undefined ? undefined : isDraft ? 'yes' : 'no',
            non_archived: isArchivedExcluded ? true : undefined,
            'not[author_username]': not?.isAuthored ? viewer.username : undefined,
            'not[assignee_username]': not?.isAssigned ? viewer.username : undefined,
        };
        const filterSets = isInvolved
            ? [
                  'author_username',
                  'assignee_username',
                  'reviewer_username',
              ].map((filterName) => {
                  return {
                      ...baseFilters,
                      [filterName]: viewer.username,
                  };
              })
            : [
                  baseFilters,
              ];
        /** Reviewers who submitted a review are found by their reviewer state, which is read later. */
        const reviewerFilterSets =
            isReviewedByViewer && !isRequested
                ? filterSets.map((filters) => {
                      return {
                          ...filters,
                          reviewer_username: viewer.username,
                      };
                  })
                : filterSets;
        /** Approvers who aren't reviewers have no reviewer state, so approvals are searched too. */
        const approvalFilterSets = isReviewedByViewer
            ? filterSets.map((filters) => {
                  return {
                      ...filters,
                      'approved_by_usernames[]': viewer.username,
                  };
              })
            : [];

        const searchedRepos =
            repos &&
            (await this.findSearchedRepos({
                repos,
                isArchivedExcluded,
            }));
        const isClientFiltered =
            !!excludedRepos || (hasAssignees != undefined && !isAssigneeCountQueried);
        const searchPaths = searchedRepos
            ? searchedRepos.map((repo) => {
                  return [
                      ...this.projectPaths(repo),
                      'merge_requests',
                  ];
              })
            : [
                  [
                      'merge_requests',
                  ],
              ];

        const isWanted = isClientFiltered
            ? (mergeRequest: Readonly<typeof gitlabListedMergeRequestShape.runtimeType>) => {
                  return !!filterPullRequests({
                      pullRequests: [
                          mapGitlabMergeRequest({
                              mergeRequest,
                              labels: [],
                              host: this.host,
                              forkRepos: {},
                          }),
                      ],
                      filters: {
                          excludedRepos,
                          hasAssignees: isAssigneeCountQueried ? undefined : hasAssignees,
                      },
                      viewer,
                  }).length;
              }
            : undefined;
        const searchFilterSets = async (filterSetGroup: typeof filterSets) => {
            return await mapConcurrently({
                maxConcurrent: maxConcurrentRequests,
                items: searchPaths.flatMap((paths) => {
                    return filterSetGroup.map((filters) => {
                        return {
                            paths,
                            filters,
                        };
                    });
                }),
                map: async ({paths, filters}) => {
                    return (
                        (await undefinedIfNotFound(
                            this.collectRestPages({
                                maxCount: needsReviewers ? Infinity : maxCount,
                                isWanted,
                                fetchRawPage: async (pageSearch) => {
                                    return await this.request({
                                        method: HttpMethod.Get,
                                        paths,
                                        search: {
                                            /**
                                             * Without this, GitLab only searches the current user's
                                             * own.
                                             */
                                            scope: 'all',
                                            state: state
                                                ? gitlabMergeRequestStateFilters[state]
                                                : 'all',
                                            created_after: createdAfter
                                                ? toUtcIsoString(createdAfter)
                                                : undefined,
                                            order_by: gitlabSorts[sort].orderBy,
                                            sort: gitlabSorts[sort].sort,
                                            with_labels_details: true,
                                            ...filters,
                                            ...pageSearch,
                                        },
                                        responseShape: listedMergeRequestPageShape,
                                        isRetryable: true,
                                    });
                                },
                            }),
                        )) || emptySearch
                    );
                },
            });
        };
        const [
            searches,
            approvalSearches,
        ] = await Promise.all([
            searchFilterSets(reviewerFilterSets),
            searchFilterSets(approvalFilterSets),
        ]);
        const allSearches = [
            ...searches,
            ...approvalSearches,
        ];
        const approvedUrls = approvalSearches.flatMap((search) => {
            return search.items.map((mergeRequest) => mergeRequest.web_url);
        });

        const sortedMergeRequests = removeDuplicates(
            allSearches.flatMap((search) => search.items),
            (mergeRequest) => mergeRequest.web_url,
        ).toSorted((first, second) => {
            return (
                sortDirectionSigns[gitlabSorts[sort].sort] *
                (toTimestamp(createUtcFullDate(first[gitlabSorts[sort].orderBy])) -
                    toTimestamp(createUtcFullDate(second[gitlabSorts[sort].orderBy])))
            );
        });

        const forkRepoLookups = new Map<number, Promise<RepoRef | undefined>>();
        const items = await mapInBatchesUntil({
            inputs: needsReviewers ? sortedMergeRequests : sortedMergeRequests.slice(0, maxCount),
            /** One extra result shows whether more were left out. */
            neededCount: needsReviewers ? maxCount + 1 : maxCount,
            /** Only filtering needs batches, to stop once enough are found. */
            countBatch(remainingMergeRequests) {
                return needsReviewers
                    ? assertWrap.isDefined(
                          packGitlabIncludeBatches(
                              remainingMergeRequests.map((mergeRequest) => {
                                  return {
                                      projectPath: findProjectPath(mergeRequest),
                                  };
                              }),
                          )[0],
                      ).length
                    : remainingMergeRequests.length;
            },
            mapBatch: async (batch) => {
                return await this.addIncludes({
                    mergeRequests: batch,
                    include,
                    ignoredCheckNames,
                    needsReviewers,
                    forkRepoLookups,
                });
            },
            isKept: ({node, pullRequest}) => {
                if (!needsReviewers) {
                    return true;
                }
                const reviewers = assertWrap.isDefined(node).reviewers?.nodes || [];
                const isRequestedNow = mapGitlabGraphqlReviewRequests({
                    reviewers,
                    origin: this.apiOrigin,
                }).some((request) => request.user?.username === viewer.username);

                return (
                    (!isRequested || isRequestedNow) &&
                    (!not?.isReviewRequested || !isRequestedNow) &&
                    (!isReviewedByViewer ||
                        approvedUrls.includes(pullRequest.url) ||
                        hasGraphqlReviewerReviewed({
                            reviewers,
                            username: viewer.username,
                        }))
                );
            },
        });

        return {
            items: items.slice(0, maxCount).map(({pullRequest}) => pullRequest),
            isTruncated:
                allSearches.some((search) => search.isTruncated) ||
                (needsReviewers ? items : sortedMergeRequests).length > maxCount,
            rateLimit: undefined,
        };
    }

    /**
     * The repos on this host that a search covers, each searched through its own project endpoint.
     * Leaves out archived repos when `isArchivedExcluded` is set, which costs one project request
     * per repo, since the project endpoint can't filter them. Repos that don't exist are left out.
     */
    protected async findSearchedRepos({
        repos,
        isArchivedExcluded,
    }: Readonly<{
        repos: ReadonlyArray<Readonly<RepoRef>>;
        isArchivedExcluded: boolean | undefined;
    }>) {
        const hostRepos = repos
            .filter((repo) => repo.host.toLowerCase() === this.host)
            .map((repo) => {
                return {
                    ...repo,
                    host: this.host,
                };
            });
        if (!isArchivedExcluded) {
            return hostRepos;
        }

        return (
            await mapConcurrently({
                maxConcurrent: maxConcurrentRequests,
                items: hostRepos,
                map: async (repo) => {
                    const repoDetails = await undefinedIfNotFound(this.forRepo(repo).getRepo());
                    return repoDetails && !repoDetails.isArchived ? repo : undefined;
                },
            })
        ).filter(check.isDefined);
    }

    protected override async implementListReviews({
        pullRequestNumber,
        maxCount = Infinity,
        include,
    }: Readonly<ListAuthoredItemsParams>) {
        const viewer = await this.getCurrentUser();
        const {reviews, users} = await this.fetchRestReviews({
            repo: this.requireRepo(),
            pullRequestNumber,
            viewer,
            mergeRequestUrl: this.createMergeRequestUrl(pullRequestNumber),
        });
        const roles = await this.findAuthorRoles({
            isIncluded: include?.[ItemInclude.AuthorRoles],
            repo: this.requireRepo(),
            users: [
                ...users,
                viewer,
            ],
        });

        return truncateItems(
            reviews.map((review) => {
                return addAuthorRole({
                    item: review,
                    roles,
                });
            }),
            maxCount,
        );
    }

    /** Review ids come from `listReviews`. */
    protected override async implementGetReview({
        pullRequestNumber,
        reviewId,
        include,
    }: Readonly<GetReviewParams>) {
        const reviews = await undefinedIfNotFound(
            this.implementListReviews({
                pullRequestNumber,
                include,
            }),
        );
        return reviews?.items.find((review) => review.id === reviewId);
    }

    /**
     * Only the current user's pending review has comments: GitLab doesn't link others to theirs.
     * Their `authorRole` is the current user's.
     */
    protected override async implementListReviewComments({
        pullRequestNumber,
        reviewId,
        maxCount = Infinity,
        include,
    }: Readonly<ListReviewCommentsParams>) {
        if (reviewId !== gitlabPendingReviewId) {
            return {
                items: [],
                isTruncated: false,
            };
        }

        const mergeRequestUrl = this.createMergeRequestUrl(pullRequestNumber);
        const draftNotes = (await this.fetchDraftNotes(this.requireRepo(), pullRequestNumber))
            .filter(isGitlabFileDraftNote)
            .map((draftNote) => {
                return mapGitlabDraftNote({
                    draftNote,
                    mergeRequestUrl,
                });
            });
        const viewer = await this.getCurrentUser();
        const roles = draftNotes.length
            ? await this.findAuthorRoles({
                  isIncluded: include?.[ItemInclude.AuthorRoles],
                  repo: this.requireRepo(),
                  users: [
                      viewer,
                  ],
              })
            : {};

        return truncateItems(
            draftNotes.map((draftNote) => {
                return {
                    ...draftNote,
                    authorRole: roles[viewer.username],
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
        const mergeRequestUrl = this.createMergeRequestUrl(pullRequestNumber);
        const notes = filterGitlabComments(await this.fetchDiscussions(pullRequestNumber));
        const roles = await this.findAuthorRoles({
            isIncluded: include?.[ItemInclude.AuthorRoles],
            repo: this.requireRepo(),
            users: notes.map((note) => note.author),
        });

        return truncateItems(
            notes.map((note) => {
                return addAuthorRole({
                    item: mapGitlabNote({
                        note,
                        mergeRequestUrl,
                    }),
                    roles,
                });
            }),
            maxCount,
        );
    }

    /**
     * Comments become draft notes. A pending review's body becomes a draft note that isn't on a
     * file. Submitting publishes every draft note the current user has on the merge request,
     * including ones from before.
     *
     * {@link ReviewVerdict.Approve} approves before posting anything, at `commitSha` when it's set,
     * so a refused approval leaves no comments behind.
     */
    protected override async implementCreateReview({
        pullRequestNumber,
        commitSha,
        verdict,
        body,
        comments = [],
    }: Readonly<CreateReviewParams>): Promise<Review> {
        const draftComments = comments.length
            ? {
                  version: await this.findDiffVersion(pullRequestNumber, commitSha),
                  comments,
              }
            : undefined;

        if (verdict) {
            return await this.publishReview({
                pullRequestNumber,
                verdict,
                body,
                commitSha,
                draftComments,
            });
        }

        if (draftComments) {
            await this.postDraftNotes({
                pullRequestNumber,
                ...draftComments,
            });
        }

        if (body) {
            await this.postDraftNote(pullRequestNumber, {
                note: body,
            });
        }

        return {
            id: gitlabPendingReviewId,
            author: await this.getCurrentUser(),
            state: ReviewState.Pending,
            commitSha,
            body: body || '',
            url: this.createMergeRequestUrl(pullRequestNumber),
            submittedAt: undefined,
        } satisfies Review;
    }

    /**
     * New comments are placed on the diff version of the pending review's first comment, or the
     * latest version when it has none. The pending review can be empty.
     */
    protected override async implementAddPendingReviewComments({
        pullRequestNumber,
        reviewId,
        comments,
    }: Readonly<AddPendingReviewCommentsParams>) {
        if (reviewId !== gitlabPendingReviewId) {
            throw new Error(
                `Review ${reviewId} isn't the current user's pending review, so comments can't be added to it.`,
            );
        } else if (!comments.length) {
            return [];
        }

        const draftNotes = await this.fetchDraftNotes(this.requireRepo(), pullRequestNumber);
        const version = await this.findDiffVersion(
            pullRequestNumber,
            draftNotes.find((draftNote) => draftNote.position?.head_sha)?.position?.head_sha ||
                undefined,
        );
        const mergeRequestUrl = this.createMergeRequestUrl(pullRequestNumber);

        return (
            await this.postDraftNotes({
                pullRequestNumber,
                version,
                comments,
            })
        ).map((draftNote) => {
            return mapGitlabDraftNote({
                draftNote,
                mergeRequestUrl,
            });
        });
    }

    public override async submitPendingReview({
        pullRequestNumber,
        reviewId,
        verdict,
        body,
        commitSha,
    }: Readonly<SubmitPendingReviewParams>) {
        if (reviewId !== gitlabPendingReviewId) {
            throw new Error(
                `Review ${reviewId} isn't the current user's pending review, so it can't be submitted.`,
            );
        }

        return await this.publishReview({
            pullRequestNumber,
            verdict,
            body,
            commitSha,
            draftComments: undefined,
        });
    }

    public override async createIssueComment({
        pullRequestNumber,
        body,
    }: Readonly<CreateIssueCommentParams>) {
        return mapGitlabNote({
            note: await this.rest({
                method: HttpMethod.Post,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber),
                    'notes',
                ],
                body: {
                    body,
                },
                responseShape: gitlabNoteShape,
            }),
            mergeRequestUrl: this.createMergeRequestUrl(pullRequestNumber),
        });
    }

    public override async updatePullRequest({
        pullRequestNumber,
        title,
        body,
    }: Readonly<UpdatePullRequestParams>) {
        return await this.mapSingleMergeRequest(
            await this.rest({
                method: HttpMethod.Put,
                paths: this.mergeRequestPaths(pullRequestNumber),
                body: {
                    title,
                    description: body,
                },
                responseShape: gitlabSingleMergeRequestShape,
            }),
        );
    }

    /**
     * GitLab replaces the whole assignee list, so this reads the current one first.
     *
     * @throws `Error` When GitLab drops any of `usernames`, such as on a tier that allows only one
     *   assignee.
     */
    public override async addAssignees({
        pullRequestNumber,
        usernames,
    }: Readonly<AddAssigneesParams>) {
        const [
            mergeRequest,
            userIds,
        ] = await Promise.all([
            this.fetchMergeRequestDetails(this.requireRepo(), pullRequestNumber),
            this.findUserIds(usernames),
        ]);

        assertUsersSaved({
            usernames,
            userIds,
            savedIds: (
                await this.updateMergeRequestUsers(pullRequestNumber, {
                    /** New users go first, since GitLab may keep only the first. */
                    assignee_ids: removeDuplicates([
                        ...userIds,
                        ...mergeRequest.assignees.map((assignee) => assignee.id),
                    ]),
                })
            ).assignees.map((assignee) => assignee.id),
            pullRequestNumber,
            listName: 'assignees',
        });
    }

    /**
     * GitLab replaces the whole reviewer list, so this reads the current one first.
     *
     * @throws `Error` When GitLab drops any of `usernames`, such as on a tier that allows only one
     *   reviewer.
     */
    protected override async implementRequestReviewers({
        pullRequestNumber,
        usernames = [],
    }: Readonly<RequestReviewersParams>) {
        const [
            mergeRequest,
            userIds,
        ] = await Promise.all([
            this.fetchMergeRequestDetails(this.requireRepo(), pullRequestNumber),
            this.findUserIds(usernames),
        ]);

        assertUsersSaved({
            usernames,
            userIds,
            savedIds: (
                await this.updateMergeRequestUsers(pullRequestNumber, {
                    /** New users go first, since GitLab may keep only the first. */
                    reviewer_ids: removeDuplicates([
                        ...userIds,
                        ...mergeRequest.reviewers.map((reviewer) => reviewer.id),
                    ]),
                })
            ).reviewers.map((reviewer) => reviewer.id),
            pullRequestNumber,
            listName: 'reviewers',
        });
    }

    /**
     * Unlike `listPullRequests`, reads reviews and draft notes through REST, so the current user's
     * pending review is exact.
     */
    protected override async implementGetPullRequestDetails({
        pullRequestNumber,
        ignoredCheckNames,
        include,
    }: Readonly<GetPullRequestDetailsParams>) {
        const [
            mergeRequest,
            viewer,
        ] = await Promise.all([
            undefinedIfNotFound(
                this.fetchMergeRequestDetails(this.requireRepo(), pullRequestNumber),
            ),
            this.getCurrentUser(),
        ]);

        if (!mergeRequest) {
            return undefined;
        }

        const [
            pullRequest,
            jobs,
            reviewContext,
            {threads, comments, discussions},
            [node],
        ] = await Promise.all([
            this.mapSingleMergeRequest(mergeRequest),
            this.fetchJobs(mergeRequest.head_pipeline),
            this.fetchReviewContext(this.requireRepo(), pullRequestNumber),
            this.collectDiscussionsWithReactions(pullRequestNumber, viewer.username),
            this.fetchIncludeNodes({
                mergeRequests: [
                    mergeRequest,
                ],
                parts: [
                    GitlabIncludePart.Pipeline,
                    GitlabIncludePart.Approvals,
                    GitlabIncludePart.Threads,
                    GitlabIncludePart.DiffStats,
                    GitlabIncludePart.Mergeability,
                ],
            }),
        ]);
        const includeNode = assertWrap.isDefined(node);
        const checks = mapGitlabJobs(jobs);
        const activityNotes = discussions.flatMap((discussion) => discussion.notes);
        const reviews = mapGitlabReviews({
            ...reviewContext,
            activityNotes,
            viewer,
            mergeRequestUrl: mergeRequest.web_url,
        });
        const reviewRequests = addGitlabReviewRequestDetails({
            requests: mapGitlabReviewRequests(reviewContext.reviewers),
            notes: activityNotes,
        });
        const roles = await this.findAuthorRoles({
            isIncluded: include?.[ItemInclude.AuthorRoles],
            repo: this.requireRepo(),
            users: [
                mergeRequest.author,
                viewer,
                ...reviewContext.reviewers.map((reviewer) => reviewer.user),
                ...reviewContext.approvals.approved_by.map((approval) => approval.user),
                ...activityNotes.filter((note) => !note.system).map((note) => note.author),
            ],
        });

        return {
            pullRequest: {
                ...pullRequest,
                authorRole: roles[mergeRequest.author.username],
                checkSummary: summarizeChecks({
                    checks,
                    ignoredCheckNames,
                }),
                reviewRequests,
                latestVerdicts: pickLatestVerdicts(reviews),
                viewerReviewStatus: mapGitlabViewerReviewStatus({
                    isAuthor: mergeRequest.author.username === viewer.username,
                    reviews,
                    reviewRequests,
                    viewerUsername: viewer.username,
                }),
                reviewGate: mapGitlabReviewGate(includeNode),
                threadCounts: mapGitlabThreadCounts(includeNode),
                ...mapGitlabDiffStats(includeNode),
                mergeStatus: mapGitlabMergeStatus({
                    detailedMergeStatus: mergeRequest.detailed_merge_status,
                    failedCheckIdentifiers: findGitlabFailedChecks(includeNode),
                    pipelineStatus: includeNode.headPipeline?.status,
                }),
                markedReadyAt: findGitlabMarkedReadyAt(activityNotes),
            } satisfies FullPullRequest & Partial<AuthorRoleFields>,
            checks,
            reviews: reviews.map((review) => {
                return addAuthorRole({
                    item: review,
                    roles,
                });
            }),
            threads: addThreadAuthorRoles({
                threads: mapGitlabReviewThreads({
                    discussions: threads,
                    headSha: mergeRequest.sha || '',
                    canResolve: this.canResolve(mergeRequest, viewer.username),
                    mergeRequestUrl: mergeRequest.web_url,
                }),
                roles,
            }),
            comments: comments.map((comment) => {
                return addAuthorRole({
                    item: comment,
                    roles,
                });
            }),
        } satisfies PullRequestDetailsWithAnyIncludes;
    }

    /**
     * Thread ids are GitLab discussion ids. `canToggleResolved` is an estimate: it's `true` for the
     * merge request's author and users who can merge it, but GitLab lets every Developer resolve
     * threads.
     */
    protected override async implementListReviewThreads({
        pullRequestNumber,
        maxCount = Infinity,
        include,
    }: Readonly<ListReviewThreadsParams>) {
        const viewer = await this.getCurrentUser();
        const [
            mergeRequest,
            {threads, discussions},
        ] = await Promise.all([
            this.fetchMergeRequestDetails(this.requireRepo(), pullRequestNumber),
            this.collectDiscussionsWithReactions(pullRequestNumber, viewer.username),
        ]);
        const roles = await this.findAuthorRoles({
            isIncluded: include?.[ItemInclude.AuthorRoles],
            repo: this.requireRepo(),
            users: discussions
                .flatMap((discussion) => discussion.notes)
                .filter((note) => !note.system)
                .map((note) => note.author),
        });

        return truncateItems(
            addThreadAuthorRoles({
                threads: mapGitlabReviewThreads({
                    discussions: threads,
                    headSha: mergeRequest.sha || '',
                    canResolve: this.canResolve(mergeRequest, viewer.username),
                    mergeRequestUrl: mergeRequest.web_url,
                }),
                roles,
            }),
            maxCount,
        );
    }

    protected override async implementReplyToThread({
        pullRequestNumber,
        threadId,
        body,
    }: Readonly<ReplyToThreadParams>) {
        return mapGitlabThreadComment({
            note: await this.rest({
                method: HttpMethod.Post,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber),
                    'discussions',
                    threadId,
                    'notes',
                ],
                body: {
                    body,
                },
                responseShape: gitlabNoteShape,
            }),
            reactions: [],
            mergeRequestUrl: this.createMergeRequestUrl(pullRequestNumber),
        });
    }

    protected override async implementSetThreadResolved({
        pullRequestNumber,
        threadId,
        isResolved,
    }: Readonly<SetThreadResolvedParams>) {
        await this.rest({
            method: HttpMethod.Put,
            paths: [
                ...this.mergeRequestPaths(pullRequestNumber),
                'discussions',
                threadId,
            ],
            body: {
                resolved: isResolved,
            },
            responseShape: unknownShape(),
        });
    }

    /** GitLab rejects a duplicate reaction, so this checks the note's reactions first. */
    protected override async implementSetReaction({
        pullRequestNumber,
        commentId,
        reaction,
        hasReacted,
    }: Readonly<SetReactionParams>) {
        const [
            viewer,
            awards,
        ] = await Promise.all([
            this.getCurrentUser(),
            this.fetchAwardEmoji(pullRequestNumber, commentId),
        ]);
        const viewerAward = awards.find((award) => {
            return (
                award.name === gitlabEmojiNames[reaction] && award.user.username === viewer.username
            );
        });
        const awardPaths = [
            ...this.mergeRequestPaths(pullRequestNumber),
            'notes',
            commentId,
            'award_emoji',
        ];

        if (hasReacted && !viewerAward) {
            await this.rest({
                method: HttpMethod.Post,
                paths: awardPaths,
                body: {
                    name: gitlabEmojiNames[reaction],
                },
                responseShape: unknownShape(),
            });
        } else if (!hasReacted && viewerAward) {
            await this.rest({
                method: HttpMethod.Delete,
                paths: [
                    ...awardPaths,
                    String(viewerAward.id),
                ],
                responseShape: unknownShape(),
            });
        }
    }

    /**
     * {@link MergeMethod.Merge} follows the project's merge method setting, which may fast-forward
     * instead of making a merge commit.
     *
     * @throws `Error` For {@link MergeMethod.Rebase}, which GitLab can't choose per merge.
     * @throws {@link MergeBlockedError} When the project's squash setting forbids `method`, when
     *   {@link MergeMethod.FastForward} is requested and the project's merge method isn't
     *   fast-forward, when the current user can't merge, or when GitLab refuses the merge.
     */
    protected override async implementMergePullRequest({
        pullRequestNumber,
        method,
        commitTitle,
        commitMessage,
        expectedHeadSha,
        isBranchDeletedAfter,
        isAutoMerge,
    }: Readonly<MergePullRequestParams>): Promise<MergePullRequestOutput> {
        const isSquash = assertWrap.isDefined(mergeMethodSquashes[method]);

        const [
            project,
            mergeRequest,
        ] = await Promise.all([
            this.rest({
                method: HttpMethod.Get,
                paths: this.projectPaths(this.requireRepo()),
                responseShape: projectSquashShape,
                isRetryable: true,
            }),
            this.fetchMergeRequestDetails(this.requireRepo(), pullRequestNumber),
        ]);
        const forcedSquash = check.isEnumValue(project.squash_option, GitlabSquashOption)
            ? forcedSquashes[project.squash_option]
            : undefined;

        if (
            method === MergeMethod.FastForward &&
            project.merge_method !== fastForwardProjectMergeMethod
        ) {
            throw new MergeBlockedError(
                `Project ${joinRepoPath(this.requireRepo())} has its merge method at '${project.merge_method || 'merge'}', so merge request !${pullRequestNumber} can't be merged with MergeMethod.FastForward.`,
            );
        } else if (forcedSquash != undefined && forcedSquash !== isSquash) {
            throw new MergeBlockedError(
                `Project ${joinRepoPath(this.requireRepo())} has its squash setting at '${project.squash_option}', so merge request !${pullRequestNumber} can't be merged with MergeMethod.${isSquash ? 'Squash' : 'Merge'}.`,
            );
        }

        if (!isSquash && mergeRequest.squash) {
            /**
             * The merge endpoint only applies `squash` when it's `true`, so it can't turn off a
             * squash the merge request already has. See `gitlab-org/gitlab`
             * `lib/api/merge_requests.rb`.
             */
            await this.rest({
                method: HttpMethod.Put,
                paths: this.mergeRequestPaths(pullRequestNumber),
                body: {
                    squash: false,
                },
                responseShape: unknownShape(),
            });
        }

        const message =
            [
                commitTitle,
                commitMessage,
            ]
                .filter(check.isTruthy)
                .join('\n\n') || undefined;

        try {
            const {state} = await this.rest({
                method: HttpMethod.Put,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber),
                    'merge',
                ],
                body: {
                    squash: isSquash,
                    [isSquash ? 'squash_commit_message' : 'merge_commit_message']: message,
                    sha: expectedHeadSha,
                    should_remove_source_branch: isBranchDeletedAfter || undefined,
                    auto_merge: isAutoMerge || undefined,
                    /**
                     * GitLab before 17.11 only knows this older name for `auto_merge`, and newer
                     * versions accept both.
                     */
                    merge_when_pipeline_succeeds: isAutoMerge || undefined,
                },
                responseShape: mergedStateShape,
            });

            return {
                isMerged: !isAutoMerge || state === GitlabMergeRequestState.Merged,
            };
        } catch (error) {
            /**
             * GitLab answers 401 when the current user can't merge this merge request, such as
             * without push access to its target branch. The reads above already proved the token
             * works.
             */
            const reason =
                error instanceof ForgeAuthError
                    ? "the current user can't merge it"
                    : error instanceof ForgeHttpError
                      ? mergeBlockedReasons[error.status]
                      : undefined;

            if (!reason) {
                throw error;
            }

            throw createMergeBlockedError({
                pullRequestNumber,
                reason,
                responseBody: error instanceof ForgeHttpError ? error.responseBody : undefined,
            });
        }
    }

    /**
     * A draft is the same merge request with a `Draft: ` title prefix. A merge request from a fork
     * is created on the fork's project, which names this repo's project as its target.
     */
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

        return await this.mapSingleMergeRequest(
            await this.rest({
                method: HttpMethod.Post,
                paths: [
                    ...this.projectPaths(isFork ? headRepo : repo),
                    'merge_requests',
                ],
                body: {
                    source_branch: headBranch,
                    target_branch: baseBranch,
                    title: isDraft ? `${gitlabDraftTitlePrefix}${title}` : title,
                    description: body,
                    target_project_id: isFork
                        ? (
                              await this.rest({
                                  method: HttpMethod.Get,
                                  paths: this.projectPaths(repo),
                                  responseShape: defineShape({
                                      id: 0,
                                  }),
                                  isRetryable: true,
                              })
                          ).id
                        : undefined,
                },
                responseShape: gitlabSingleMergeRequestShape,
            }),
        );
    }

    /**
     * Joins the merge request's diffs, which say how each file changed, with its diff stats, which
     * count lines. A file the diff stats leave out has no `additions` or `deletions`.
     */
    public override async listChangedFiles({
        pullRequestNumber,
        maxCount = Infinity,
    }: Readonly<ListPullRequestItemsParams>) {
        const [
            diffs,
            lineCounts,
        ] = await Promise.all([
            this.collectRestPages({
                maxCount,
                fetchRawPage: async (pageSearch) => {
                    return await this.request({
                        method: HttpMethod.Get,
                        paths: [
                            ...this.mergeRequestPaths(pullRequestNumber),
                            'diffs',
                        ],
                        search: pageSearch,
                        responseShape: diffPageShape,
                        isRetryable: true,
                    });
                },
            }),
            this.fetchDiffStats(pullRequestNumber),
        ]);

        return {
            ...diffs,
            items: diffs.items.map((diff) => {
                return mapGitlabChangedFile({
                    diff,
                    lineCount: lineCounts[diff.new_path],
                });
            }),
        };
    }

    /** `POST /markdown` with `gfm`, so references resolve against this project. */
    public override async renderMarkdown({text}: Readonly<RenderMarkdownParams>) {
        return (
            await this.rest({
                method: HttpMethod.Post,
                paths: [
                    'markdown',
                ],
                body: {
                    text,
                    gfm: true,
                    project: joinRepoPath(this.requireRepo()),
                },
                responseShape: defineShape({
                    html: '',
                }),
            })
        ).html;
    }

    protected override async implementGetFileContents({
        ref,
        path,
    }: Readonly<GetFileContentsParams>) {
        const file = await undefinedIfNotFound(
            this.requestBytes({
                method: HttpMethod.Get,
                paths: [
                    ...this.projectPaths(this.requireRepo()),
                    'repository',
                    'files',
                    path,
                    'raw',
                ],
                search: {
                    ref,
                },
                isRetryable: true,
            }),
        );

        return file?.bytes;
    }

    /**
     * The commit's merge requests only name their labels and leave out `baseSha`, so the one it
     * picks is read again.
     */
    public override async findPullRequestForCommit({
        commitSha,
    }: Readonly<FindPullRequestForCommitParams>) {
        const mergeRequests = await undefinedIfNotFound(
            this.rest({
                method: HttpMethod.Get,
                paths: [
                    ...this.projectPaths(this.requireRepo()),
                    'repository',
                    'commits',
                    commitSha,
                    'merge_requests',
                ],
                responseShape: mergeRequestPageShape,
                isRetryable: true,
            }),
        );
        const picked =
            mergeRequests &&
            pickPullRequestForCommit(
                mergeRequests.map((mergeRequest) => {
                    return {
                        number: mergeRequest.iid,
                        state: mapGitlabMergeRequestState(mergeRequest.state),
                    };
                }),
            );

        return picked && (await undefinedIfNotFound(this.getPullRequestByNumber(picked.number)));
    }

    public override async getReleaseByTag({tagName}: Readonly<GetReleaseByTagParams>) {
        const release = await undefinedIfNotFound(
            this.rest({
                method: HttpMethod.Get,
                paths: [
                    ...this.projectPaths(this.requireRepo()),
                    'releases',
                    tagName,
                ],
                responseShape: gitlabReleaseShape,
                isRetryable: true,
            }),
        );
        return release && mapGitlabRelease(release);
    }

    /**
     * Without `targetCommitish`, this looks up the repo's default branch, since GitLab needs a ref
     * to create a missing tag.
     */
    protected override async implementCreateRelease({
        tagName,
        targetCommitish,
        name,
        body,
    }: Readonly<CreateReleaseParams>) {
        const ref =
            targetCommitish ||
            (
                await this.rest({
                    method: HttpMethod.Get,
                    paths: this.projectPaths(this.requireRepo()),
                    responseShape: defineShape({
                        default_branch: '',
                    }),
                    isRetryable: true,
                })
            ).default_branch;

        return mapGitlabRelease(
            await this.rest({
                method: HttpMethod.Post,
                paths: [
                    ...this.projectPaths(this.requireRepo()),
                    'releases',
                ],
                body: {
                    tag_name: tagName,
                    ref,
                    name: name || tagName,
                    description: body,
                },
                responseShape: gitlabReleaseShape,
            }),
        );
    }

    /** `releaseId` is the tag name. */
    protected override async implementUpdateRelease({
        releaseId,
        name,
        body,
    }: Readonly<UpdateReleaseParams>) {
        return mapGitlabRelease(
            await this.rest({
                method: HttpMethod.Put,
                paths: [
                    ...this.projectPaths(this.requireRepo()),
                    'releases',
                    releaseId,
                ],
                body: {
                    name,
                    description: body,
                },
                responseShape: gitlabReleaseShape,
            }),
        );
    }

    /**
     * `workflow` is the pipeline's `name`. The server filters by it from GitLab 15.11, and older
     * servers ignore the unknown filter, so the names are also checked here. `branch` also matches
     * a tag name.
     */
    protected override async implementListCiRuns({
        workflow,
        branch,
        maxCount = Infinity,
    }: Readonly<ListCiRunsParams>) {
        const {items, isTruncated} = await this.collectRestPages({
            maxCount,
            isWanted: workflow
                ? (pipeline: Readonly<typeof gitlabPipelineShape.runtimeType>) => {
                      return pipeline.name === workflow;
                  }
                : undefined,
            fetchRawPage: async (pageSearch) => {
                return await this.request({
                    method: HttpMethod.Get,
                    paths: [
                        ...this.projectPaths(this.requireRepo()),
                        'pipelines',
                    ],
                    search: {
                        name: workflow,
                        ref: branch,
                        order_by: 'id',
                        sort: GitlabSortDirection.Descending,
                        ...pageSearch,
                    },
                    responseShape: defineShape([
                        gitlabPipelineShape,
                    ]),
                    isRetryable: true,
                });
            },
        });

        return {
            items: items.map(mapGitlabPipeline),
            isTruncated,
        };
    }

    /**
     * Leaves out trigger jobs (bridges), which have no logs and run a downstream pipeline, and jobs
     * that a retry replaced.
     */
    protected override async implementListCiJobs({ciRunId}: Readonly<CiRunIdParams>) {
        const repo = this.requireRepo();

        return (
            await this.fetchJobs({
                id: Number(ciRunId),
                project_id: joinRepoPath(repo),
            })
        ).map(mapGitlabCiJob);
    }

    /** Needs the Owner role. */
    protected override async implementDeleteCiRun({ciRunId}: Readonly<CiRunIdParams>) {
        await this.rest({
            method: HttpMethod.Delete,
            paths: [
                ...this.projectPaths(this.requireRepo()),
                'pipelines',
                ciRunId,
            ],
            responseShape: unknownShape(),
        });
    }

    /** GitLab also retries the pipeline's canceled jobs. */
    protected override async implementRerunFailedJobs({ciRunId}: Readonly<CiRunIdParams>) {
        await this.rest({
            method: HttpMethod.Post,
            paths: [
                ...this.projectPaths(this.requireRepo()),
                'pipelines',
                ciRunId,
                'retry',
            ],
            responseShape: unknownShape(),
        });
    }

    protected override async implementGetJobLog({jobId}: Readonly<GetJobLogParams>) {
        const {bytes} = await this.requestBytes({
            method: HttpMethod.Get,
            paths: [
                ...this.projectPaths(this.requireRepo()),
                'jobs',
                jobId,
                'trace',
            ],
            isRetryable: true,
        });
        return new TextDecoder().decode(bytes);
    }

    protected override resolveCapabilities() {
        return {
            [ForgeCapability.AddPendingReviewComments]: true,
            /** GitLab's API can't mark files viewed. */
            [ForgeCapability.MarkFilesViewed]: false,
            [ForgeCapability.ReplyToThread]: true,
            [ForgeCapability.SetThreadResolved]: true,
            [ForgeCapability.SetReaction]: true,
            [ForgeCapability.FileReviewComments]: true,
            [ForgeCapability.FastForwardMerge]: true,
            /** GitLab picks rebase or fast-forward through the project's merge method setting. */
            [ForgeCapability.RebaseMerge]: false,
            [ForgeCapability.TeamReviewRequests]: false,
            [ForgeCapability.ReleaseDraftsAndPrereleases]: false,
            [ForgeCapability.SetReleaseLatest]: false,
            /** GitLab release "assets" are only links to files hosted elsewhere. */
            [ForgeCapability.ReleaseAssets]: false,
            [ForgeCapability.CiRuns]: true,
            [ForgeCapability.DeleteCiRun]: true,
            [ForgeCapability.RerunFailedJobs]: true,
            [ForgeCapability.CiJobLogs]: true,
        };
    }

    /** Same as {@link RestGitForge.request} but also keeps the rate limit headers. */
    protected override async request<const ResponseShape extends Shape>(
        params: Readonly<ForgeRestParams<ResponseShape>>,
    ) {
        const response = await super.request(params);
        this.cacheRateLimit(response.headers);
        return response;
    }

    /**
     * Keeps the rate limit from a response. A response without rate limit headers keeps the last
     * one.
     */
    protected cacheRateLimit(headers: Readonly<Headers>) {
        this.rateLimitCache.latest = readRateLimitHeaders(headers) || this.rateLimitCache.latest;
    }

    protected override createRestHeaders(token: string) {
        return {
            Authorization: `Bearer ${token}`,
        };
    }

    /**
     * Pages through a list endpoint with `page` and `per_page`, following `X-Next-Page`. GitLab
     * leaves out `X-Total` for large results, so that isn't used.
     */
    protected async collectRestPages<RawItem>({
        maxCount,
        maxPageSize = pageSize,
        fetchRawPage,
        isWanted,
    }: Readonly<{
        maxCount: number;
        /** @default GitLab's maximum `per_page` */
        maxPageSize?: number | undefined;
        fetchRawPage: (pageSearch: {page: number; per_page: number}) => Promise<{
            headers: Headers;
            body: RawItem[];
        }>;
        /** Items it rejects don't count toward `maxCount`. */
        isWanted?: ((rawItem: RawItem) => boolean) | undefined;
    }>) {
        return await collectPages({
            maxCount,
            async fetchPage(
                cursor: Readonly<{page: number; perPage: number}> | undefined,
                {neededCount},
            ) {
                /**
                 * `page` counts in units of `per_page`, so the first page's size is kept for every
                 * later page. A filtered list can't know how many it needs, so it takes full
                 * pages.
                 */
                const perPage =
                    cursor?.perPage ??
                    (isWanted ? maxPageSize : Math.min(maxPageSize, neededCount));
                const {headers, body} = await fetchRawPage({
                    page: cursor?.page ?? 1,
                    per_page: perPage,
                });
                const nextPage = Number(headers.get('x-next-page'));

                return {
                    items: isWanted ? body.filter(isWanted) : body,
                    nextCursor: nextPage
                        ? {
                              page: nextPage,
                              perPage,
                          }
                        : undefined,
                };
            },
        });
    }

    /** Every item from a list endpoint, unchanged. */
    protected async collectAllRestItems<RawItem>(
        fetchRawPage: (pageSearch: {page: number; per_page: number}) => Promise<{
            headers: Headers;
            body: RawItem[];
        }>,
    ) {
        return (
            await this.collectRestPages({
                maxCount: Infinity,
                fetchRawPage,
            })
        ).items;
    }

    /** The REST path segments for `repo`, with its full `owner/name` path as one segment. */
    protected projectPaths(repo: Readonly<RepoRef>) {
        return [
            'projects',
            joinRepoPath(repo),
        ];
    }

    /** The REST path segments for one merge request. */
    protected mergeRequestPaths(
        pullRequestNumber: number,
        repo: Readonly<RepoRef> = this.requireRepo(),
    ) {
        return [
            ...this.projectPaths(repo),
            'merge_requests',
            String(pullRequestNumber),
        ];
    }

    /** The merge request's web page, built locally to save a request. */
    protected createMergeRequestUrl(pullRequestNumber: number) {
        return buildUrl(this.apiOrigin, {
            paths: [
                ...this.serverUrl.basePaths,
                this.requireRepo().owner,
                this.requireRepo().name,
                '-',
                'merge_requests',
                String(pullRequestNumber),
            ],
        }).href;
    }

    /** The raw merge request, which throws a {@link ForgeHttpError} if it's missing. */
    protected async fetchMergeRequest(repo: Readonly<RepoRef>, pullRequestNumber: number) {
        return await this.rest({
            method: HttpMethod.Get,
            paths: this.mergeRequestPaths(pullRequestNumber, repo),
            responseShape: gitlabSingleMergeRequestShape,
            isRetryable: true,
        });
    }

    /**
     * Converts a merge request from the single merge request endpoint, which only names its labels,
     * so their colors are read from a list.
     */
    protected async mapSingleMergeRequest(
        mergeRequest: Readonly<typeof gitlabSingleMergeRequestShape.runtimeType>,
    ) {
        const [
            labels,
            forkRepos,
        ] = await Promise.all([
            mergeRequest.labels.length
                ? this.fetchLabels(
                      parseGitlabReferenceRepo({
                          reference: mergeRequest.references.full,
                          host: this.host,
                      }),
                      mergeRequest.iid,
                  )
                : [],
            this.findForkRepos([
                mergeRequest,
            ]),
        ]);

        return mapGitlabMergeRequest({
            mergeRequest,
            labels,
            host: this.host,
            forkRepos,
        });
    }

    /** Line counts by file path. GitLab leaves out files with no line diff, such as binaries. */
    protected async fetchDiffStats(pullRequestNumber: number) {
        const {project} = await this.graphql({
            query: diffStatsQuery,
            variables: {
                fullPath: joinRepoPath(this.requireRepo()),
                iid: String(pullRequestNumber),
            },
            responseShape: diffStatsResponseShape,
        });

        return arrayToObject(project?.mergeRequest?.diffStats || [], (stat) => {
            return {
                key: stat.path,
                value: stat,
            };
        });
    }

    /** One merge request's labels with their colors. */
    protected async fetchLabels(repo: Readonly<RepoRef>, pullRequestNumber: number) {
        const [listed] = await this.rest({
            method: HttpMethod.Get,
            paths: [
                ...this.projectPaths(repo),
                'merge_requests',
            ],
            search: {
                'iids[]': pullRequestNumber,
                with_labels_details: true,
            },
            responseShape: mergeRequestLabelsPageShape,
            isRetryable: true,
        });
        return listed?.labels || [];
    }

    /**
     * The repo of each fork that one of `mergeRequests` comes from, by project id. `lookups` shares
     * lookups across calls, so each fork is read once. A fork that's gone or hidden from the
     * current user is left out.
     */
    protected async findForkRepos(
        mergeRequests: ReadonlyArray<
            Readonly<
                Pick<
                    typeof gitlabMergeRequestShape.runtimeType,
                    'source_project_id' | 'target_project_id'
                >
            >
        >,
        lookups = new Map<number, Promise<RepoRef | undefined>>(),
    ) {
        const projectIds = removeDuplicates(
            mergeRequests
                .filter((mergeRequest) => {
                    return mergeRequest.source_project_id !== mergeRequest.target_project_id;
                })
                .map((mergeRequest) => mergeRequest.source_project_id)
                .filter(check.isNumber),
        );

        return arrayToObject(
            await mapConcurrently({
                maxConcurrent: maxConcurrentRequests,
                items: projectIds,
                map: async (projectId) => {
                    const lookup = lookups.get(projectId) || this.fetchProjectRepo(projectId);
                    lookups.set(projectId, lookup);

                    return {
                        projectId,
                        repo: await lookup,
                    };
                },
            }),
            ({projectId, repo}) => {
                return {
                    key: projectId,
                    value: repo,
                };
            },
        );
    }

    /** Resolves to `undefined` when the project is gone or hidden from the current user. */
    protected async fetchProjectRepo(projectId: number) {
        const project = await undefinedIfNotFound(
            this.rest({
                method: HttpMethod.Get,
                paths: [
                    'projects',
                    projectId,
                ],
                responseShape: projectPathShape,
                isRetryable: true,
            }),
        );

        return (
            project && {
                host: this.host,
                owner: project.namespace.full_path,
                name: project.path,
            }
        );
    }

    /** Same as {@link GitlabForge.fetchMergeRequest} but validates the details-only fields too. */
    protected async fetchMergeRequestDetails(repo: Readonly<RepoRef>, pullRequestNumber: number) {
        return await this.rest({
            method: HttpMethod.Get,
            paths: this.mergeRequestPaths(pullRequestNumber, repo),
            responseShape: gitlabMergeRequestDetailsShape,
            isRetryable: true,
        });
    }

    /**
     * Resolves to no jobs when there's no pipeline. A fork's pipeline runs in the fork, so this
     * uses the pipeline's own project.
     */
    protected async fetchJobs(
        pipeline:
            | Readonly<{
                  id: number;
                  /** The project's id or full path. */
                  project_id: number | string;
              }>
            | null
            | undefined,
    ) {
        if (!pipeline) {
            return [];
        }

        return await this.collectAllRestItems(async (pageSearch) => {
            return await this.request({
                method: HttpMethod.Get,
                paths: [
                    'projects',
                    String(pipeline.project_id),
                    'pipelines',
                    String(pipeline.id),
                    'jobs',
                ],
                search: pageSearch,
                responseShape: defineShape([
                    gitlabJobShape,
                ]),
                isRetryable: true,
            });
        });
    }

    /**
     * Converts listed merge requests to pull requests with the fields `include` selects, in order,
     * each with its include query result. The include query covers every field except
     * {@link PullRequestInclude.ReadyAt}, in as few queries as fit GitLab's complexity limit. Some
     * merge requests cost more:
     *
     * - {@link PullRequestInclude.Checks}: a head pipeline with too many jobs for one query reads them
     *   all through REST.
     * - {@link PullRequestInclude.Reviews}: a review GraphQL can't date reads every review through
     *   REST, as `listReviews` does. A server without GraphQL approval fields, such as GitLab
     *   Community Edition, reads each merge request's approvals through REST.
     * - {@link PullRequestInclude.ReadyAt}: always reads the activity notes through REST, newest
     *   first, until the latest "marked as ready" one.
     */
    protected async addIncludes({
        mergeRequests,
        include,
        ignoredCheckNames,
        needsReviewers,
        forkRepoLookups,
    }: Readonly<{
        mergeRequests: ReadonlyArray<Readonly<typeof gitlabListedMergeRequestShape.runtimeType>>;
        include: Readonly<PullRequestIncludeSelection> | undefined;
        ignoredCheckNames: ReadonlyArray<string> | undefined;
        /** Adds the reviewers to each include query result, even when `include` doesn't need them. */
        needsReviewers: boolean;
        forkRepoLookups?: Map<number, Promise<RepoRef | undefined>> | undefined;
    }>) {
        const [
            forkRepos,
            nodes,
            viewer,
        ] = await Promise.all([
            this.findForkRepos(mergeRequests, forkRepoLookups),
            this.fetchIncludeNodes({
                mergeRequests,
                parts: findGitlabIncludeParts({
                    selection: include,
                    needsReviewers,
                }),
            }),
            include?.[PullRequestInclude.Reviews] ? this.getCurrentUser() : undefined,
        ]);

        return await mapConcurrently({
            maxConcurrent: maxConcurrentRequests,
            items: mergeRequests.map((mergeRequest, index) => {
                return {
                    mergeRequest,
                    node: nodes[index],
                };
            }),
            map: async ({mergeRequest, node}) => {
                const repo = parseGitlabReferenceRepo({
                    reference: mergeRequest.references.full,
                    host: this.host,
                });
                const [
                    checks,
                    reviewFields,
                    markedReadyAt,
                    roles,
                ] = await Promise.all([
                    include?.[PullRequestInclude.Checks]
                        ? this.mapIncludeChecks(assertWrap.isDefined(node))
                        : undefined,
                    include?.[PullRequestInclude.Reviews]
                        ? this.mapIncludeReviews({
                              mergeRequest,
                              node: assertWrap.isDefined(node),
                              repo,
                              viewer: assertWrap.isDefined(viewer),
                          })
                        : undefined,
                    include?.[PullRequestInclude.ReadyAt]
                        ? this.fetchMarkedReadyAt(repo, mergeRequest.iid)
                        : undefined,
                    this.findAuthorRoles({
                        isIncluded: include?.[PullRequestInclude.AuthorRoles],
                        repo,
                        users: [
                            mergeRequest.author,
                        ],
                    }),
                ]);

                const pullRequest: PullRequestWithAnyIncludes = {
                    ...mapGitlabMergeRequest({
                        mergeRequest,
                        labels: mergeRequest.labels,
                        host: this.host,
                        forkRepos,
                    }),
                    ...(checks
                        ? {
                              checkSummary: summarizeChecks({
                                  checks,
                                  ignoredCheckNames,
                              }),
                          }
                        : {}),
                    ...reviewFields,
                    ...(include?.[PullRequestInclude.AuthorRoles]
                        ? {
                              authorRole: roles[mergeRequest.author.username],
                          }
                        : {}),
                    ...(include?.[PullRequestInclude.Threads]
                        ? {
                              threadCounts: mapGitlabThreadCounts(assertWrap.isDefined(node)),
                          }
                        : {}),
                    ...(include?.[PullRequestInclude.DiffStats]
                        ? mapGitlabDiffStats(assertWrap.isDefined(node))
                        : {}),
                    ...(include?.[PullRequestInclude.MergeStatus]
                        ? {
                              mergeStatus: mapGitlabMergeStatus({
                                  detailedMergeStatus: mergeRequest.detailed_merge_status,
                                  failedCheckIdentifiers: findGitlabFailedChecks(
                                      assertWrap.isDefined(node),
                                  ),
                                  pipelineStatus: node?.headPipeline?.status,
                              }),
                          }
                        : {}),
                    ...(include?.[PullRequestInclude.ReadyAt]
                        ? {
                              markedReadyAt,
                          }
                        : {}),
                };

                return {
                    pullRequest,
                    node,
                };
            },
        });
    }

    /**
     * Runs the include query for `parts` on each merge request, in order. Resolves to `undefined`
     * for each when `parts` is empty, without sending a request.
     *
     * When the server's GraphQL has no approval fields, as on GitLab Community Edition, the first
     * query that asks for them fails. That's remembered, and the approval fields come from one REST
     * request per merge request from then on.
     */
    protected async fetchIncludeNodes({
        mergeRequests,
        parts,
    }: Readonly<{
        mergeRequests: ReadonlyArray<
            Readonly<Pick<typeof gitlabMergeRequestShape.runtimeType, 'iid' | 'references'>>
        >;
        parts: ReadonlyArray<GitlabIncludePart>;
    }>): Promise<(GitlabIncludeNode | undefined)[]> {
        if (!parts.includes(GitlabIncludePart.Approvals)) {
            return await this.fetchGraphqlIncludeNodes({
                mergeRequests,
                parts,
            });
        }

        if (this.approvalFieldsCache.isInGraphql !== false) {
            try {
                const nodes = await this.fetchGraphqlIncludeNodes({
                    mergeRequests,
                    parts,
                });
                this.approvalFieldsCache.isInGraphql = true;

                return nodes;
            } catch (error) {
                if (!isGitlabMissingApprovalFieldsError(error)) {
                    throw error;
                }
                this.approvalFieldsCache.isInGraphql = false;
            }
        }

        const nodes = await this.fetchGraphqlIncludeNodes({
            mergeRequests,
            parts: parts.filter((part) => part !== GitlabIncludePart.Approvals),
        });

        return await mapConcurrently({
            maxConcurrent: maxConcurrentRequests,
            items: nodes.map((node, index) => {
                return {
                    node,
                    mergeRequest: assertWrap.isDefined(mergeRequests[index]),
                };
            }),
            map: async ({node, mergeRequest}) => {
                return {
                    ...assertWrap.isDefined(node),
                    ...mapGitlabRestApprovalFields(
                        await this.rest({
                            method: HttpMethod.Get,
                            paths: [
                                ...this.mergeRequestPaths(
                                    mergeRequest.iid,
                                    parseGitlabReferenceRepo({
                                        reference: mergeRequest.references.full,
                                        host: this.host,
                                    }),
                                ),
                                'approvals',
                            ],
                            responseShape: gitlabApprovalsShape,
                            isRetryable: true,
                        }),
                    ),
                };
            },
        });
    }

    /** One include query per batch of merge requests. */
    protected async fetchGraphqlIncludeNodes({
        mergeRequests,
        parts,
    }: Readonly<{
        mergeRequests: ReadonlyArray<
            Readonly<Pick<typeof gitlabMergeRequestShape.runtimeType, 'iid' | 'references'>>
        >;
        parts: ReadonlyArray<GitlabIncludePart>;
    }>): Promise<(GitlabIncludeNode | undefined)[]> {
        if (!parts.length) {
            return mergeRequests.map(() => undefined);
        }

        const refs = mergeRequests.map((mergeRequest) => {
            return {
                projectPath: findProjectPath(mergeRequest),
                iid: mergeRequest.iid,
            };
        });
        const results = (
            await mapConcurrently({
                maxConcurrent: maxConcurrentRequests,
                items: packGitlabIncludeBatches(refs),
                map: async (batch) => {
                    const {query, variables, aliases} = createGitlabIncludeQuery({
                        mergeRequests: batch,
                        parts,
                    });
                    const data = await this.graphql({
                        query,
                        variables,
                        responseShape: defineShape(
                            arrayToObject(aliases, ({alias}) => {
                                return {
                                    key: alias,
                                    value: gitlabIncludeProjectShape,
                                };
                            }),
                        ),
                    });

                    return aliases.flatMap(({alias, projectPath}) => {
                        return (data[alias]?.mergeRequests.nodes || []).map((node) => {
                            return {
                                projectPath,
                                node,
                            };
                        });
                    });
                },
            })
        ).flat();

        return refs.map(({projectPath, iid}) => {
            return assertWrap.isDefined(
                results.find((result) => {
                    return result.projectPath === projectPath && result.node.iid === String(iid);
                })?.node,
                `GitLab's GraphQL API didn't return merge request ${projectPath}!${iid}`,
            );
        });
    }

    /** The head pipeline's jobs as checks, from the include query or else REST. */
    protected async mapIncludeChecks(node: Readonly<GitlabIncludeNode>) {
        return (
            mapGitlabIncludeJobs({
                pipeline: node.headPipeline,
                origin: this.apiOrigin,
            }) ||
            mapGitlabJobs(
                await this.fetchJobs({
                    id: parseGitlabGlobalId(assertWrap.isDefined(node.headPipeline).id),
                    project_id: assertWrap.isDefined(node.headPipeline).project.fullPath,
                }),
            )
        );
    }

    /** The {@link PullRequestInclude.Reviews} fields from the include query, or else REST. */
    protected async mapIncludeReviews({
        mergeRequest,
        node,
        repo,
        viewer,
    }: Readonly<{
        mergeRequest: Readonly<typeof gitlabMergeRequestShape.runtimeType>;
        node: Readonly<GitlabIncludeNode>;
        repo: Readonly<RepoRef>;
        viewer: Readonly<ForgeUser>;
    }>) {
        const graphqlReviewers = node.reviewers?.nodes || [];
        const graphqlReviews = mapGitlabGraphqlReviews({
            approvers: node.approvedBy?.nodes || [],
            reviewers: graphqlReviewers,
            viewer,
            mergeRequestUrl: mergeRequest.web_url,
            origin: this.apiOrigin,
        });
        const {reviews, reviewRequests: basicRequests} = graphqlReviews
            ? {
                  reviews: graphqlReviews,
                  reviewRequests: mapGitlabGraphqlReviewRequests({
                      reviewers: graphqlReviewers,
                      origin: this.apiOrigin,
                  }),
              }
            : await this.fetchRestReviews({
                  repo,
                  pullRequestNumber: mergeRequest.iid,
                  viewer,
                  mergeRequestUrl: mergeRequest.web_url,
              });
        const reviewRequests = addGitlabReviewRequestDetails({
            requests: basicRequests,
            notes: await this.fetchReviewRequestNotes({
                repo,
                pullRequestNumber: mergeRequest.iid,
                requests: basicRequests,
            }),
        });

        return {
            reviewRequests,
            latestVerdicts: pickLatestVerdicts(reviews),
            viewerReviewStatus: mapGitlabViewerReviewStatus({
                isAuthor: mergeRequest.author.username === viewer.username,
                reviews,
                reviewRequests,
                viewerUsername: viewer.username,
            }),
            reviewGate: mapGitlabReviewGate(node),
        };
    }

    /** Every review and open review request, read through REST. */
    protected async fetchRestReviews({
        repo,
        pullRequestNumber,
        viewer,
        mergeRequestUrl,
    }: Readonly<{
        repo: Readonly<RepoRef>;
        pullRequestNumber: number;
        viewer: Readonly<ForgeUser>;
        mergeRequestUrl: string;
    }>) {
        const reviewContext = await this.fetchReviewContext(repo, pullRequestNumber);

        return {
            reviews: mapGitlabReviews({
                ...reviewContext,
                activityNotes: await this.fetchActivityNotes(
                    repo,
                    pullRequestNumber,
                    reviewContext.reviewers,
                ),
                viewer,
                mergeRequestUrl,
            }),
            reviewRequests: mapGitlabReviewRequests(reviewContext.reviewers),
            users: [
                ...reviewContext.reviewers.map((reviewer) => reviewer.user),
                ...reviewContext.approvals.approved_by.map((approval) => approval.user),
            ],
        };
    }

    /**
     * Every review request's "requested review from" note, newest first, read until each requested
     * user has one. Skips the request when nobody is requested.
     */
    protected async fetchReviewRequestNotes({
        repo,
        pullRequestNumber,
        requests,
    }: Readonly<{
        repo: Readonly<RepoRef>;
        pullRequestNumber: number;
        requests: ReadonlyArray<Readonly<ReviewRequest>>;
    }>) {
        const usernames = requests
            .map((request) => request.user?.username)
            .filter((username) => check.isString(username));

        if (!usernames.length) {
            return [];
        }

        const {items} = await collectPages({
            fetchPage: async (
                cursor: Readonly<{page: number; found: ReadonlyArray<string>}> | undefined,
            ) => {
                const {headers, body} = await this.request({
                    method: HttpMethod.Get,
                    paths: [
                        ...this.mergeRequestPaths(pullRequestNumber, repo),
                        'notes',
                    ],
                    search: {
                        activity_filter: 'only_activity',
                        order_by: 'created_at',
                        sort: GitlabSortDirection.Descending,
                        page: cursor?.page ?? 1,
                        per_page: pageSize,
                    },
                    responseShape: requestNotePageShape,
                    isRetryable: true,
                });
                const wanted = body.filter((note) => {
                    return usernames.some((username) => isGitlabReviewRequestNote(note, username));
                });
                const found = [
                    ...(cursor?.found || []),
                    ...usernames.filter((username) => {
                        return wanted.some((note) => isGitlabReviewRequestNote(note, username));
                    }),
                ];
                const nextPage = Number(headers.get('x-next-page'));

                return {
                    items: wanted,
                    nextCursor:
                        nextPage && !usernames.every((username) => found.includes(username))
                            ? {
                                  page: nextPage,
                                  found,
                              }
                            : undefined,
                };
            },
        });

        return items;
    }

    /**
     * The role of each distinct user in `repo`, keyed by username. GitLab says it with one
     * `members/all` request per user, which the forge's author role cache remembers. Resolves to
     * `{}` without a request when `isIncluded` isn't set.
     */
    protected async findAuthorRoles({
        isIncluded,
        repo,
        users,
    }: Readonly<{
        isIncluded: true | undefined;
        repo: Readonly<RepoRef>;
        users: ReadonlyArray<Readonly<{id?: number | undefined; username: string}>>;
    }>) {
        if (!isIncluded) {
            return {};
        }

        return await this.authorRoleCache.getRoles({
            repo,
            usernames: users.map((user) => user.username),
            fetchRole: async (username) => {
                const userId =
                    users.find((user) => user.username === username)?.id ??
                    (
                        await this.findUserIds([
                            username,
                        ])
                    )[0];

                try {
                    return mapGitlabAccessLevel(
                        (
                            await this.rest({
                                method: HttpMethod.Get,
                                paths: [
                                    ...this.projectPaths(repo),
                                    'members',
                                    'all',
                                    assertWrap.isDefined(userId),
                                ],
                                responseShape: projectMemberShape,
                                isRetryable: true,
                            })
                        ).access_level,
                    );
                } catch (error) {
                    /** GitLab answers 404 for a user with no membership, which is no role. */
                    if (isNotFound(error)) {
                        return AuthorRole.None;
                    } else if (
                        error instanceof ForgeAuthError ||
                        hasHttpStatus(error, HttpStatus.Forbidden)
                    ) {
                        return undefined;
                    } else {
                        throw error;
                    }
                }
            },
        });
    }

    /**
     * When the merge request was last marked ready, reading its activity newest first until it
     * finds that.
     */
    protected async fetchMarkedReadyAt(repo: Readonly<RepoRef>, pullRequestNumber: number) {
        const {
            items: [readyNote],
        } = await this.collectRestPages({
            maxCount: 1,
            isWanted: isGitlabReadyNote,
            fetchRawPage: async (pageSearch) => {
                return await this.request({
                    method: HttpMethod.Get,
                    paths: [
                        ...this.mergeRequestPaths(pullRequestNumber, repo),
                        'notes',
                    ],
                    search: {
                        activity_filter: 'only_activity',
                        order_by: 'created_at',
                        sort: GitlabSortDirection.Descending,
                        ...pageSearch,
                    },
                    responseShape: activityNotePageShape,
                    isRetryable: true,
                });
            },
        });

        return readyNote && createUtcFullDate(readyNote.created_at);
    }

    /** What `mapGitlabReviews` needs, other than the current user. */
    protected async fetchReviewContext(repo: Readonly<RepoRef>, pullRequestNumber: number) {
        const [
            reviewers,
            approvals,
            draftNotes,
        ] = await Promise.all([
            this.rest({
                method: HttpMethod.Get,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber, repo),
                    'reviewers',
                ],
                responseShape: reviewerListShape,
                isRetryable: true,
            }),
            this.rest({
                method: HttpMethod.Get,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber, repo),
                    'approvals',
                ],
                responseShape: gitlabApprovalsShape,
                isRetryable: true,
            }),
            this.fetchDraftNotes(repo, pullRequestNumber),
        ]);

        return {
            reviewers,
            approvals,
            draftNotes,
        };
    }

    /**
     * The merge request's system notes, which `mapGitlabReviews` uses to date reviews. Skips the
     * request when no reviewer's state needs one.
     */
    protected async fetchActivityNotes(
        repo: Readonly<RepoRef>,
        pullRequestNumber: number,
        reviewers: ReadonlyArray<Readonly<typeof gitlabReviewerShape.runtimeType>>,
    ) {
        if (!needsGitlabActivityNotes(reviewers)) {
            return [];
        }

        return await this.collectAllRestItems(async (pageSearch) => {
            return await this.request({
                method: HttpMethod.Get,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber, repo),
                    'notes',
                ],
                search: {
                    activity_filter: 'only_activity',
                    ...pageSearch,
                },
                responseShape: activityNotePageShape,
                isRetryable: true,
            });
        });
    }

    /** Only the current user's: GitLab never shows anyone else's draft notes. */
    protected async fetchDraftNotes(repo: Readonly<RepoRef>, pullRequestNumber: number) {
        return await this.collectAllRestItems(async (pageSearch) => {
            return await this.request({
                method: HttpMethod.Get,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber, repo),
                    'draft_notes',
                ],
                search: pageSearch,
                responseShape: draftNotePageShape,
                isRetryable: true,
            });
        });
    }

    /** Every discussion on the merge request, across all pages. */
    protected async fetchDiscussions(pullRequestNumber: number) {
        return await this.collectAllRestItems(async (pageSearch) => {
            return await this.request({
                method: HttpMethod.Get,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber),
                    'discussions',
                ],
                search: pageSearch,
                responseShape: discussionPageShape,
                isRetryable: true,
            });
        });
    }

    /** Every emoji reaction on one note, across all pages. */
    protected async fetchAwardEmoji(pullRequestNumber: number, noteId: string) {
        const awards = await this.collectAllRestItems(async (pageSearch) => {
            return await this.request({
                method: HttpMethod.Get,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber),
                    'notes',
                    noteId,
                    'award_emoji',
                ],
                search: pageSearch,
                responseShape: awardEmojiPageShape,
                isRetryable: true,
            });
        });

        return awards.map((award) => {
            return {
                id: award.id,
                name: award.name,
                user: mapGitlabUser(award.user),
            };
        });
    }

    /**
     * Every thread and conversation comment, with each note's reactions and no system notes, plus
     * the raw discussions they came from.
     */
    protected async collectDiscussionsWithReactions(
        pullRequestNumber: number,
        viewerUsername: string,
    ) {
        const [
            discussions,
            noteAwards,
        ] = await Promise.all([
            this.fetchDiscussions(pullRequestNumber),
            this.fetchNoteAwards(pullRequestNumber),
        ]);
        /** GraphQL left these notes' reactions out or cut them short, so they're read through REST. */
        const restAwards = arrayToObject(
            await mapConcurrently({
                maxConcurrent: maxConcurrentRequests,
                items: discussions
                    .flatMap((discussion) => discussion.notes)
                    .filter((note) => {
                        return (
                            !note.system &&
                            (noteAwards.truncatedNoteIds.includes(note.id) ||
                                (noteAwards.hasTruncatedNotes &&
                                    !(note.id in noteAwards.awardsByNoteId)))
                        );
                    }),
                map: async (note) => {
                    return {
                        noteId: note.id,
                        awards: await this.fetchAwardEmoji(pullRequestNumber, String(note.id)),
                    };
                },
            }),
            ({noteId, awards}) => {
                return {
                    key: noteId,
                    value: awards,
                };
            },
        );
        const awardsByNoteId = {
            ...noteAwards.awardsByNoteId,
            ...restAwards,
        };
        const mergeRequestUrl = this.createMergeRequestUrl(pullRequestNumber);

        return {
            discussions,
            threads: discussions
                .filter(isGitlabThread)
                .map((discussion): GitlabDiscussionWithReactions => {
                    return {
                        id: discussion.id,
                        notes: discussion.notes
                            .filter((note) => !note.system)
                            .map((note) => {
                                return {
                                    note,
                                    reactions: findReactions({
                                        awardsByNoteId,
                                        noteId: note.id,
                                        viewerUsername,
                                    }),
                                };
                            }),
                    };
                }),
            comments: filterGitlabComments(discussions).map((note): PullRequestComment => {
                return mapGitlabThreadComment({
                    note,
                    reactions: findReactions({
                        awardsByNoteId,
                        noteId: note.id,
                        viewerUsername,
                    }),
                    mergeRequestUrl,
                });
            }),
        };
    }

    /**
     * Every note's reactions, by note id. REST only lists reactions one note at a time, which can
     * use up gitlab.com's per-user request limit on a single merge request, so this uses GraphQL.
     * GraphQL pages each thread's notes and each note's reactions separately, so it also reports
     * which ones it cut short: `truncatedNoteIds` for notes with more reactions, and
     * `hasTruncatedNotes` when some thread has notes it left out entirely.
     */
    protected async fetchNoteAwards(pullRequestNumber: number) {
        const {items: discussions} = await collectPages({
            fetchPage: async (cursor: string | undefined) => {
                const {project} = await this.graphql({
                    query: noteAwardsQuery,
                    variables: {
                        fullPath: joinRepoPath(this.requireRepo()),
                        iid: String(pullRequestNumber),
                        after: cursor,
                    },
                    responseShape: noteAwardsResponseShape,
                });
                /** A missing merge request also fails its REST requests, which report it. */
                const page = project?.mergeRequest?.discussions;

                return {
                    items: page?.nodes || [],
                    nextCursor:
                        (page?.pageInfo.hasNextPage && page.pageInfo.endCursor) || undefined,
                };
            },
        });
        const notes = discussions.flatMap((discussion) => discussion.notes.nodes);

        return {
            awardsByNoteId: arrayToObject(notes, (note) => {
                return {
                    key: parseGitlabGlobalId(note.id),
                    value: note.awardEmoji.nodes.map((award) => {
                        return {
                            name: award.name,
                            user: mapGitlabGraphqlUser({
                                user: award.user,
                                origin: this.apiOrigin,
                            }),
                        };
                    }),
                };
            }),
            truncatedNoteIds: notes
                .filter((note) => note.awardEmoji.pageInfo.hasNextPage)
                .map((note) => parseGitlabGlobalId(note.id)),
            hasTruncatedNotes: discussions.some((discussion) => {
                return discussion.notes.pageInfo.hasNextPage;
            }),
        };
    }

    /**
     * Sends a GraphQL request with this forge's auth. GitLab reports GraphQL errors with HTTP 200,
     * so they're thrown here.
     */
    protected async graphql<const ResponseShape extends Shape>({
        query,
        variables,
        responseShape,
    }: Readonly<{
        query: string;
        variables: Readonly<Record<string, unknown>>;
        responseShape: ResponseShape;
    }>) {
        const response = await forgeRequest({
            ...this.requestDefaults,
            method: HttpMethod.Post,
            url: buildUrl(this.apiOrigin, {
                paths: [
                    ...this.serverUrl.basePaths,
                    'api',
                    'graphql',
                ],
            }).href,
            headers: this.createRestHeaders((await this.getCredential()).token),
            body: {
                query,
                variables,
            },
            /** Queries only read, so they're safe to retry. */
            isRetryable: true,
        });
        this.cacheRateLimit(response.headers);
        const body = assertWrapValidShape(response.body, graphqlResponseShape);

        if (body.errors?.length) {
            throw new GitlabGraphqlError({
                errors: body.errors,
            });
        }

        return assertWrapValidShape(body.data, responseShape);
    }

    /**
     * Mirrors who GitLab lets resolve threads, as closely as the merge request shows: its author,
     * or anyone who can merge it.
     */
    protected canResolve(
        mergeRequest: Readonly<typeof gitlabMergeRequestDetailsShape.runtimeType>,
        viewerUsername: string,
    ) {
        return mergeRequest.author.username === viewerUsername || mergeRequest.user.can_merge;
    }

    /**
     * The diff version whose head is `commitSha`, or the latest version when `commitSha` is
     * `undefined`.
     */
    protected async findDiffVersion(pullRequestNumber: number, commitSha: string | undefined) {
        const versions = await this.collectAllRestItems(async (pageSearch) => {
            return await this.request({
                method: HttpMethod.Get,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber),
                    'versions',
                ],
                search: pageSearch,
                responseShape: defineShape([
                    gitlabDiffVersionShape,
                ]),
                isRetryable: true,
            });
        });
        const version = commitSha
            ? versions.find((entry) => entry.head_commit_sha === commitSha)
            : versions[0];

        if (!version) {
            throw new Error(
                `Commit ${commitSha || '(latest)'} was never the head of merge request !${pullRequestNumber}, so GitLab can't place review comments on it.`,
            );
        }
        return version;
    }

    /** Never retried, since a retry could post a comment twice. */
    protected async postDraftNotes({
        pullRequestNumber,
        version,
        comments,
    }: Readonly<{
        pullRequestNumber: number;
        version: Readonly<typeof gitlabDiffVersionShape.runtimeType>;
        comments: ReadonlyArray<Readonly<NewReviewComment>>;
    }>) {
        const {diffs} = await this.rest({
            method: HttpMethod.Get,
            paths: [
                ...this.mergeRequestPaths(pullRequestNumber),
                'versions',
                String(version.id),
            ],
            responseShape: defineShape({
                diffs: [
                    gitlabDiffFileShape,
                ],
            }),
            isRetryable: true,
        });

        return await awaitedBlockingMap(comments, async (comment) => {
            return await this.postDraftNote(
                pullRequestNumber,
                createGitlabDraftNoteInput({
                    comment,
                    version,
                    diffFiles: diffs,
                }),
            );
        });
    }

    /** Adds one draft note to the current user's pending review. */
    protected async postDraftNote(
        pullRequestNumber: number,
        body: Readonly<
            Pick<ReturnType<typeof createGitlabDraftNoteInput>, 'note'> &
                Partial<ReturnType<typeof createGitlabDraftNoteInput>>
        >,
    ) {
        return await this.rest({
            method: HttpMethod.Post,
            paths: [
                ...this.mergeRequestPaths(pullRequestNumber),
                'draft_notes',
            ],
            body,
            responseShape: gitlabDraftNoteShape,
        });
    }

    /**
     * Approves the merge request at `commitSha`, or at any head when it's `undefined`.
     *
     * @throws `Error` When GitLab refuses the approval or the head moved past `commitSha`.
     */
    protected async approve({
        pullRequestNumber,
        commitSha,
    }: Readonly<
        PullRequestNumberParams & {
            commitSha: string | undefined;
        }
    >) {
        try {
            await this.rest({
                method: HttpMethod.Post,
                paths: [
                    ...this.mergeRequestPaths(pullRequestNumber),
                    'approve',
                ],
                body: {
                    sha: commitSha,
                },
                responseShape: unknownShape(),
            });
        } catch (error) {
            /**
             * GitLab answers 401 for every refused approval, so the token may be fine. See
             * `gitlab-org/gitlab` `lib/api/merge_request_approvals.rb`.
             */
            if (error instanceof ForgeAuthError) {
                throw new ApprovalRefusedError(
                    `GitLab refused to approve merge request !${pullRequestNumber}: the current user already approved it, can't approve it (such as its author, when the project forbids that), or it's merged.`,
                    {
                        cause: error,
                    },
                );
            } else if (hasHttpStatus(error, HttpStatus.Conflict)) {
                throw new ApprovalRefusedError(
                    `Merge request !${pullRequestNumber}'s head moved past ${commitSha}, so GitLab refused to approve it.`,
                    {
                        cause: error,
                    },
                );
            } else {
                throw error;
            }
        }
    }

    /**
     * Approves first for {@link ReviewVerdict.Approve}, so a refused approval leaves no comments
     * behind. Then posts `draftComments` and publishes every draft note the current user has, with
     * `body` as a summary comment. GitLab publishes even when there are no drafts.
     */
    protected async publishReview({
        pullRequestNumber,
        verdict,
        body,
        commitSha,
        draftComments,
    }: Readonly<
        PullRequestNumberParams & {
            verdict: ReviewVerdict;
            body: string | undefined;
            commitSha: string | undefined;
            draftComments:
                | {
                      version: Readonly<typeof gitlabDiffVersionShape.runtimeType>;
                      comments: ReadonlyArray<Readonly<NewReviewComment>>;
                  }
                | undefined;
        }
    >) {
        const viewer = await this.getCurrentUser();

        if (gitlabReviewerStates[verdict].isApproval) {
            await this.approve({
                pullRequestNumber,
                commitSha,
            });
        }

        if (draftComments) {
            await this.postDraftNotes({
                pullRequestNumber,
                ...draftComments,
            });
        }

        await this.rest({
            method: HttpMethod.Post,
            paths: [
                ...this.mergeRequestPaths(pullRequestNumber),
                'draft_notes',
                'bulk_publish',
            ],
            body: {
                note: body || undefined,
                reviewer_state: gitlabReviewerStates[verdict].reviewerState,
            },
            responseShape: unknownShape(),
        });

        const state = gitlabVerdictReviewStates[verdict];

        return {
            id: createGitlabReviewId(state, viewer.username),
            author: viewer,
            state,
            commitSha,
            body: body || '',
            url: this.createMergeRequestUrl(pullRequestNumber),
            submittedAt: getNowInUtcTimezone(),
        } satisfies Review;
    }

    /** GitLab sets reviewers and assignees by user id. */
    protected async findUserIds(usernames: ReadonlyArray<string>) {
        return await Promise.all(
            usernames.map(async (username) => {
                const users = await this.rest({
                    method: HttpMethod.Get,
                    paths: [
                        'users',
                    ],
                    search: {
                        username,
                    },
                    responseShape: defineShape([
                        {
                            id: 0,
                        },
                    ]),
                    isRetryable: true,
                });

                return assertWrap.isDefined(users[0], `GitLab has no user named '${username}'.`).id;
            }),
        );
    }

    /**
     * Updates the merge request with `body`, which sets its assignees or reviewers, and resolves to
     * the ones GitLab saved.
     */
    protected async updateMergeRequestUsers(
        pullRequestNumber: number,
        body: Readonly<
            PartialWithUndefined<{
                assignee_ids: ReadonlyArray<number>;
                reviewer_ids: ReadonlyArray<number>;
            }>
        >,
    ) {
        return await this.rest({
            method: HttpMethod.Put,
            paths: this.mergeRequestPaths(pullRequestNumber),
            body,
            responseShape: mergeRequestUsersShape,
        });
    }
}
