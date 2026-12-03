import {check} from '@augment-vir/assert';
import {getObjectTypedValues} from '@augment-vir/common';
import {createUtcFullDate, toUtcIsoString} from 'date-vir';
import {defineShape, enumShape, exactShape, nullableShape, unionShape} from 'object-shape-tester';
import {
    CheckState,
    emptyCheckCounts,
    rollUpCheckState,
    type Check,
    type CheckCounts,
} from '../../data/check-summary.js';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {PullRequestSort, PullRequestState} from '../../data/pull-request.js';
import {type SearchPullRequestsParams} from '../../forge/git-forge.js';
import {isSameRepo} from '../../repo/is-same-repo.js';
import {githubConnectionPageFields, githubPageInfoShape} from './github-pull-request.js';

/**
 * GitHub's GraphQL `CheckStatusState` values.
 *
 * @category Internal
 */
export enum GithubCheckStatus {
    Completed = 'COMPLETED',
    InProgress = 'IN_PROGRESS',
    Pending = 'PENDING',
    Queued = 'QUEUED',
    Requested = 'REQUESTED',
    Waiting = 'WAITING',
}

/**
 * GitHub's GraphQL `CheckConclusionState` values.
 *
 * @category Internal
 */
export enum GithubCheckConclusion {
    ActionRequired = 'ACTION_REQUIRED',
    Cancelled = 'CANCELLED',
    Failure = 'FAILURE',
    Neutral = 'NEUTRAL',
    Skipped = 'SKIPPED',
    Stale = 'STALE',
    StartupFailure = 'STARTUP_FAILURE',
    Success = 'SUCCESS',
    TimedOut = 'TIMED_OUT',
}

/**
 * GitHub's GraphQL `StatusState` values, used by commit statuses.
 *
 * @category Internal
 */
export enum GithubStatusState {
    Error = 'ERROR',
    Expected = 'EXPECTED',
    Failure = 'FAILURE',
    Pending = 'PENDING',
    Success = 'SUCCESS',
}

const checkStatusCiStatuses: Readonly<Record<GithubCheckStatus, CiStatus>> = {
    [GithubCheckStatus.Completed]: CiStatus.Completed,
    [GithubCheckStatus.InProgress]: CiStatus.Running,
    [GithubCheckStatus.Pending]: CiStatus.Queued,
    [GithubCheckStatus.Queued]: CiStatus.Queued,
    [GithubCheckStatus.Requested]: CiStatus.Queued,
    [GithubCheckStatus.Waiting]: CiStatus.Queued,
};

const checkConclusionCiConclusions: Readonly<Record<GithubCheckConclusion, CiConclusion>> = {
    [GithubCheckConclusion.ActionRequired]: CiConclusion.ActionRequired,
    [GithubCheckConclusion.Cancelled]: CiConclusion.Cancelled,
    [GithubCheckConclusion.Failure]: CiConclusion.Failure,
    [GithubCheckConclusion.Neutral]: CiConclusion.Neutral,
    [GithubCheckConclusion.Skipped]: CiConclusion.Skipped,
    [GithubCheckConclusion.Stale]: CiConclusion.Neutral,
    [GithubCheckConclusion.StartupFailure]: CiConclusion.Failure,
    [GithubCheckConclusion.Success]: CiConclusion.Success,
    [GithubCheckConclusion.TimedOut]: CiConclusion.TimedOut,
};

/** Commit statuses never run, so they are queued until they report a result. */
const statusCiConclusions: Readonly<Record<GithubStatusState, CiConclusion | undefined>> = {
    [GithubStatusState.Error]: CiConclusion.Failure,
    [GithubStatusState.Expected]: undefined,
    [GithubStatusState.Failure]: CiConclusion.Failure,
    [GithubStatusState.Pending]: undefined,
    [GithubStatusState.Success]: CiConclusion.Success,
};

/**
 * The search qualifier that filters by each state.
 *
 * @category Internal
 */
export const searchStateQualifiers: Readonly<Record<PullRequestState, string>> = {
    [PullRequestState.Open]: 'is:open',
    [PullRequestState.Closed]: 'is:closed is:unmerged',
    [PullRequestState.Merged]: 'is:merged',
};

/**
 * The search qualifier that sorts by each sort.
 *
 * @category Internal
 */
export const searchSortQualifiers: Readonly<Record<PullRequestSort, string>> = {
    [PullRequestSort.CreatedAscending]: 'sort:created-asc',
    [PullRequestSort.CreatedDescending]: 'sort:created-desc',
    [PullRequestSort.UpdatedAscending]: 'sort:updated-asc',
    [PullRequestSort.UpdatedDescending]: 'sort:updated-desc',
};

/**
 * The most `repo:` or `-repo:` terms that one search query may hold. GitHub's GraphQL search
 * accepts at least this many without truncating results, but fails with `RESOURCE_LIMITS_EXCEEDED`
 * for queries with far more.
 *
 * @category Internal
 */
export const maxGithubSearchRepoCount = 100;

function filterHostRepos({
    repos,
    host,
}: Readonly<{
    repos: SearchPullRequestsParams['repos'];
    host: string;
}>) {
    return (repos ?? []).filter((repo) => repo.host.toLowerCase() === host.toLowerCase());
}

/**
 * Builds the GitHub search query string for {@link SearchPullRequestsParams}. `host` is the forge's
 * own host: `repos` and `excludedRepos` entries on any other host are dropped, since a pull request
 * on this host is never in them.
 *
 * Returns `undefined` when no pull request can match: `repos` has no repo on this host that isn't
 * excluded, or a filter and its `not` counterpart contradict. The query can't express those itself,
 * since GitHub drops the positive qualifier when the same qualifier is also negated (and when
 * `assignee:@me` meets `no:assignee`), so such a query matches the wrong pull requests rather than
 * none.
 *
 * Throws when the repo filters hold more than {@link maxGithubSearchRepoCount} repos.
 *
 * @category Internal
 */
export function createGithubSearchQuery({
    host,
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
}: Readonly<SearchPullRequestsParams & {host: string}>) {
    const isContradiction =
        (isAuthored && not?.isAuthored) ||
        (isAssigned && not?.isAssigned) ||
        ((isReviewRequested || isRequestedDirectly) && not?.isReviewRequested) ||
        (isAssigned && hasAssignees === false);
    const hostExcludedRepos = filterHostRepos({
        repos: excludedRepos,
        host,
    });
    const searchedRepos = filterHostRepos({
        repos,
        host,
    }).filter((repo) => {
        return !hostExcludedRepos.some((excludedRepo) => {
            return isSameRepo({
                first: repo,
                second: excludedRepo,
            });
        });
    });
    if (isContradiction || (repos && !searchedRepos.length)) {
        return undefined;
    }
    /**
     * Excluding repos only matters when no repos are searched, since the searched repos already
     * leave out the rest.
     */
    const repoQualifiers = repos
        ? searchedRepos.map((repo) => `repo:${repo.owner}/${repo.name}`)
        : hostExcludedRepos.map((repo) => `-repo:${repo.owner}/${repo.name}`);
    if (repoQualifiers.length > maxGithubSearchRepoCount) {
        throw new Error(
            `Cannot search ${repoQualifiers.length} repos at once, GitHub searches support at most ${maxGithubSearchRepoCount} in 'repos' or in 'excludedRepos'.`,
        );
    }

    return [
        'is:pr',
        state ? searchStateQualifiers[state] : undefined,
        /** Already implied by `user-review-requested:@me`. */
        isReviewRequested && !isRequestedDirectly ? 'review-requested:@me' : undefined,
        isRequestedDirectly ? 'user-review-requested:@me' : undefined,
        isReviewedByViewer ? 'reviewed-by:@me' : undefined,
        isInvolved ? 'involves:@me' : undefined,
        isAssigned ? 'assignee:@me' : undefined,
        isAuthored ? 'author:@me' : undefined,
        isDraft == undefined ? undefined : `draft:${isDraft}`,
        /** Already implied by `assignee:@me`. */
        isAssigned || hasAssignees == undefined
            ? undefined
            : hasAssignees
              ? 'assignee:*'
              : 'no:assignee',
        isArchivedExcluded ? 'archived:false' : undefined,
        not?.isReviewRequested ? '-review-requested:@me' : undefined,
        not?.isAssigned ? '-assignee:@me' : undefined,
        not?.isAuthored ? '-author:@me' : undefined,
        ...repoQualifiers,
        createdAfter ? `created:>${toUtcIsoString(createdAfter)}` : undefined,
        searchSortQualifiers[sort],
    ]
        .filter(check.isTruthy)
        .join(' ');
}

/**
 * The GraphQL selection for a `RateLimit`, matching {@link githubRateLimitShape}.
 *
 * @category Internal
 */
export const githubRateLimitFields = 'rateLimit { cost limit remaining resetAt }';

/**
 * Shape definition for a GitHub GraphQL `RateLimit`.
 *
 * @category Internal
 */
export const githubRateLimitShape = defineShape({
    cost: 0,
    limit: 0,
    remaining: 0,
    resetAt: '',
});

const countsByStateShape = [
    {
        state: '',
        count: 0,
    },
];

/**
 * Shape definition for a GitHub GraphQL `StatusCheckRollup` selected with only its check counts.
 *
 * @category Internal
 */
export const githubCheckCountsRollupShape = defineShape({
    contexts: {
        checkRunCountsByState: countsByStateShape,
        statusContextCountsByState: countsByStateShape,
    },
});

/** A commit status reports a result only once it leaves pending, so it stays queued until then. */
function readStatusOutcome(state: GithubStatusState) {
    const conclusion = statusCiConclusions[state];

    return {
        status: conclusion ? CiStatus.Completed : CiStatus.Queued,
        conclusion,
    };
}

/**
 * `checkRunCountsByState` mixes conclusions and statuses into one list of states. States GitHub
 * adds later count as neutral rather than failing the whole search.
 */
function readCheckRunCountState(state: string) {
    if (check.isEnumValue(state, GithubCheckConclusion)) {
        return rollUpCheckState({
            status: CiStatus.Completed,
            conclusion: checkConclusionCiConclusions[state],
        });
    } else if (check.isEnumValue(state, GithubCheckStatus)) {
        return rollUpCheckState({
            status: checkStatusCiStatuses[state],
            conclusion: undefined,
        });
    } else {
        return CheckState.Neutral;
    }
}

/**
 * Totals a pull request's raw check counts. These count every re-run of a check separately.
 *
 * @category Internal
 */
export function countGithubChecks(
    statusCheckRollup: Readonly<typeof githubCheckCountsRollupShape.runtimeType>,
) {
    const entries = [
        ...statusCheckRollup.contexts.checkRunCountsByState.map((entry) => {
            return {
                count: entry.count,
                state: readCheckRunCountState(entry.state),
            };
        }),
        ...statusCheckRollup.contexts.statusContextCountsByState.map((entry) => {
            return {
                count: entry.count,
                state: check.isEnumValue(entry.state, GithubStatusState)
                    ? rollUpCheckState(readStatusOutcome(entry.state))
                    : CheckState.Neutral,
            };
        }),
    ];

    return entries.reduce<CheckCounts>(
        (total, entry) => {
            return {
                ...total,
                [entry.state]: total[entry.state] + entry.count,
            };
        },
        {
            ...emptyCheckCounts,
        },
    );
}

/**
 * Which pull request argument a check context selection passes to `isRequired`.
 *
 * @category Internal
 */
export enum GithubPullRequestArgument {
    /** Needs a `$pullRequestId: ID!` variable. */
    Id = 'pullRequestId',
    /** Needs a `$pullRequestNumber: Int!` variable. */
    Number = 'pullRequestNumber',
}

/**
 * The GraphQL selection for a `StatusCheckRollupContext`, matching {@link githubCheckContextShape}.
 *
 * @category Internal
 */
export function createGithubCheckContextFields(pullRequestArgument: GithubPullRequestArgument) {
    const isRequiredField = `isRequired(${pullRequestArgument}: $${pullRequestArgument})`;

    return [
        '__typename',
        `... on CheckRun { name title status conclusion startedAt detailsUrl ${isRequiredField} checkSuite { workflowRun { databaseId event workflow { name } } } }`,
        `... on StatusContext { context description state targetUrl createdAt ${isRequiredField} }`,
    ].join(' ');
}

/**
 * The GraphQL selection for a `StatusCheckRollupContext`, matching {@link githubCheckContextShape}.
 * Needs a `$pullRequestId: ID!` variable.
 *
 * @category Internal
 */
export const githubCheckContextFields = createGithubCheckContextFields(
    GithubPullRequestArgument.Id,
);

/**
 * Shape definition for a GitHub GraphQL `StatusCheckRollupContext`.
 *
 * @category Internal
 */
export const githubCheckContextShape = unionShape(
    defineShape({
        __typename: exactShape('CheckRun'),
        name: '',
        title: nullableShape(''),
        status: enumShape(GithubCheckStatus),
        conclusion: nullableShape(enumShape(GithubCheckConclusion)),
        /** `null` while queued. */
        startedAt: nullableShape(''),
        detailsUrl: nullableShape(''),
        isRequired: false,
        checkSuite: {
            workflowRun: nullableShape(
                defineShape({
                    databaseId: 0,
                    /** What triggered the run, such as `push` or `pull_request`. */
                    event: '',
                    workflow: {
                        name: '',
                    },
                }),
            ),
        },
    }),
    defineShape({
        __typename: exactShape('StatusContext'),
        context: '',
        description: nullableShape(''),
        state: enumShape(GithubStatusState),
        targetUrl: nullableShape(''),
        createdAt: '',
        isRequired: false,
    }),
);

/**
 * A GitHub GraphQL `StatusCheckRollupContext`: a check run or a commit status.
 *
 * @category Internal
 */
export type GithubCheckContext = typeof githubCheckContextShape.runtimeType;

/** Sorts after every real timestamp, since a queued run hasn't started yet. */
const queuedStartTime = '9999-12-31T23:59:59Z';

function readCheckContext(context: Readonly<GithubCheckContext>) {
    if (context.__typename === 'CheckRun') {
        const outcome = {
            status: checkStatusCiStatuses[context.status],
            conclusion: context.conclusion
                ? checkConclusionCiConclusions[context.conclusion]
                : undefined,
        };

        return {
            /**
             * A push to a pull request's branch can run the same job for both `push` and
             * `pull_request` on the same commit, and those are separate results, not re-runs.
             */
            key: JSON.stringify([
                context.checkSuite.workflowRun?.workflow.name,
                context.checkSuite.workflowRun?.event,
                context.name,
            ]),
            startTime: context.startedAt || queuedStartTime,
            check: {
                name: context.name,
                workflowName: context.checkSuite.workflowRun?.workflow.name,
                isRequired: context.isRequired,
                state: rollUpCheckState(outcome),
                ...outcome,
                description: context.title || '',
                url: context.detailsUrl || '',
                startedAt: context.startedAt ? createUtcFullDate(context.startedAt) : undefined,
                ciRunId: context.checkSuite.workflowRun
                    ? `${context.checkSuite.workflowRun.databaseId}`
                    : undefined,
            } satisfies Check,
        };
    }

    const outcome = readStatusOutcome(context.state);

    return {
        key: JSON.stringify([
            context.context,
        ]),
        startTime: context.createdAt,
        check: {
            name: context.context,
            workflowName: undefined,
            isRequired: context.isRequired,
            state: rollUpCheckState(outcome),
            ...outcome,
            description: context.description || '',
            url: context.targetUrl || '',
            startedAt: createUtcFullDate(context.createdAt),
            ciRunId: undefined,
        } satisfies Check,
    };
}

/**
 * Keeps only the latest run of each check. GitHub reports every run of a workflow on the head
 * commit, including runs that a later run replaced.
 *
 * @category Internal
 */
export function dedupeGithubChecks(contexts: ReadonlyArray<Readonly<GithubCheckContext>>) {
    const latestByKey = contexts
        .map(readCheckContext)
        .reduce<Readonly<Record<string, ReturnType<typeof readCheckContext>>>>((latest, entry) => {
            const existing = latest[entry.key];
            return existing && existing.startTime >= entry.startTime
                ? latest
                : {
                      ...latest,
                      [entry.key]: entry,
                  };
        }, {});

    return getObjectTypedValues(latestByKey).map((entry) => entry.check);
}

/**
 * The GraphQL selection for one page of a pull request's head commit check contexts, matching
 * {@link githubCheckContextsPageShape}.
 *
 * @category Internal
 */
export const githubCheckContextsPageQuery = [
    'query($pullRequestId: ID!, $first: Int!, $after: String) {',
    githubRateLimitFields,
    'node(id: $pullRequestId) { ... on PullRequest { commits(last: 1) { nodes { commit { statusCheckRollup {',
    `contexts(first: $first, after: $after) { ${githubConnectionPageFields} nodes { ${githubCheckContextFields} } }`,
    '} } } } } }',
    '}',
].join(' ');

/**
 * Shape definition for the response to {@link githubCheckContextsPageQuery}.
 *
 * @category Internal
 */
export const githubCheckContextsPageShape = defineShape({
    rateLimit: githubRateLimitShape,
    node: {
        commits: {
            nodes: [
                {
                    commit: {
                        statusCheckRollup: nullableShape(
                            defineShape({
                                contexts: {
                                    pageInfo: githubPageInfoShape,
                                    nodes: [
                                        githubCheckContextShape,
                                    ],
                                },
                            }),
                        ),
                    },
                },
            ],
        },
    },
});
