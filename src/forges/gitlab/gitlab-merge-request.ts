import {assertWrap, check} from '@augment-vir/assert';
import {type PartialWithUndefined} from '@augment-vir/common';
import {createUtcFullDate} from 'date-vir';
import {defineShape, intersectShape, nullableShape, optionalShape} from 'object-shape-tester';
import {rollUpCheckState, type Check} from '../../data/check-summary.js';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {type ForgeUser} from '../../data/forge-user.js';
import {normalizeLabelColor, type Label} from '../../data/label.js';
import {
    checkStateMergeBlockers,
    createMergeStatus,
    MergeBlocker,
    type MergeStatus,
} from '../../data/merge-status.js';
import {PullRequestState, type PullRequest} from '../../data/pull-request.js';
import {splitRepoPath, type RepoRef} from '../../data/repo-ref.js';

/**
 * GitLab's merge request `state` values.
 *
 * @category Internal
 */
export enum GitlabMergeRequestState {
    Opened = 'opened',
    Closed = 'closed',
    Merged = 'merged',
    /** Briefly set while GitLab merges. */
    Locked = 'locked',
}

/**
 * Maps this package's {@link PullRequestState} to the `state` query param that GitLab filters by.
 *
 * @category Internal
 */
export const gitlabMergeRequestStateFilters: Readonly<
    Record<PullRequestState, GitlabMergeRequestState>
> = {
    [PullRequestState.Open]: GitlabMergeRequestState.Opened,
    [PullRequestState.Closed]: GitlabMergeRequestState.Closed,
    [PullRequestState.Merged]: GitlabMergeRequestState.Merged,
};

const pullRequestStates: Readonly<Record<GitlabMergeRequestState, PullRequestState>> = {
    [GitlabMergeRequestState.Opened]: PullRequestState.Open,
    [GitlabMergeRequestState.Closed]: PullRequestState.Closed,
    [GitlabMergeRequestState.Merged]: PullRequestState.Merged,
    [GitlabMergeRequestState.Locked]: PullRequestState.Open,
};

/**
 * Shape definition for a GitLab user, as embedded in other responses.
 *
 * @category Internal
 */
export const gitlabUserShape = defineShape({
    id: 0,
    username: '',
    name: '',
    /** `null` when the instance hides avatars. */
    avatar_url: nullableShape(''),
    web_url: '',
    /** Missing on some endpoints, such as the reviewers list. */
    bot: optionalShape(false, {
        alsoUndefined: true,
    }),
});

/**
 * Shape definition for a GitLab label with its details, as lists give it with
 * `with_labels_details=true`.
 *
 * @category Internal
 */
export const gitlabLabelShape = defineShape({
    name: '',
    /** Such as `#dc143c`. */
    color: '',
});

/**
 * Shape definition for a GitLab merge request, with the fields that every merge request endpoint
 * returns. Lists and the single merge request endpoint return `labels` in different forms, so it's
 * left out.
 *
 * @category Internal
 */
export const gitlabMergeRequestShape = defineShape({
    iid: 0,
    web_url: '',
    title: '',
    description: nullableShape(''),
    author: gitlabUserShape,
    assignees: [
        gitlabUserShape,
    ],
    state: '',
    source_branch: '',
    target_branch: '',
    /** `null` when the source branch has no commits. */
    sha: nullableShape(''),
    draft: false,
    /** `null` once the fork that held the source branch is deleted. */
    source_project_id: nullableShape(0),
    target_project_id: 0,
    created_at: '',
    updated_at: '',
    /** `null` for a merged merge request, which only sets `merged_at`. */
    closed_at: nullableShape(''),
    merged_at: nullableShape(''),
    /** Whoever merged it, or turned on auto-merge for it. */
    merge_user: nullableShape(gitlabUserShape),
    /** Lags behind changes: GitLab rechecks it in the background. */
    detailed_merge_status: '',
    references: {
        /** Such as `group/subgroup/project!5`. */
        full: '',
    },
});

/**
 * Shape definition for a GitLab merge request in a list fetched with `with_labels_details=true`.
 *
 * @category Internal
 */
export const gitlabListedMergeRequestShape = intersectShape(gitlabMergeRequestShape, {
    labels: [
        gitlabLabelShape,
    ],
});

/**
 * Shape definition for a GitLab merge request from the single merge request endpoint, which ignores
 * `with_labels_details`.
 *
 * @category Internal
 */
export const gitlabSingleMergeRequestShape = intersectShape(gitlabMergeRequestShape, {
    labels: [
        '',
    ],
    /** `null` while GitLab hasn't computed the diff. */
    diff_refs: nullableShape({
        /** The merge base. */
        base_sha: '',
        /** The target branch's tip when the diff was computed. */
        start_sha: '',
    }),
});

/**
 * Shape definition for a single GitLab merge request, with the fields this package reads only for
 * its details.
 *
 * @category Internal
 */
export const gitlabMergeRequestDetailsShape = intersectShape(gitlabSingleMergeRequestShape, {
    head_pipeline: nullableShape({
        id: 0,
        /** The source project's id, which differs from the merge request's project for a fork. */
        project_id: 0,
    }),
    /** Whether the merge request itself asks to squash, which the project's setting can override. */
    squash: false,
    reviewers: [
        {
            id: 0,
        },
    ],
    /** The current user's permissions. */
    user: {
        can_merge: false,
    },
});

/**
 * Shape definition for a GitLab CI job.
 *
 * @category Internal
 */
export const gitlabJobShape = defineShape({
    id: 0,
    name: '',
    status: '',
    allow_failure: false,
    web_url: '',
    started_at: nullableShape(''),
    finished_at: nullableShape(''),
    pipeline: {
        id: 0,
    },
});

/**
 * GitLab's CI job `status` values.
 *
 * @category Internal
 */
export enum GitlabJobStatus {
    Created = 'created',
    WaitingForResource = 'waiting_for_resource',
    Preparing = 'preparing',
    Pending = 'pending',
    Running = 'running',
    Success = 'success',
    Failed = 'failed',
    Canceling = 'canceling',
    Canceled = 'canceled',
    Skipped = 'skipped',
    Manual = 'manual',
    Scheduled = 'scheduled',
}

const jobCiOutcomes: Readonly<
    Record<GitlabJobStatus, {status: CiStatus; conclusion?: CiConclusion}>
> = {
    [GitlabJobStatus.Created]: {
        status: CiStatus.Queued,
    },
    [GitlabJobStatus.WaitingForResource]: {
        status: CiStatus.Queued,
    },
    [GitlabJobStatus.Preparing]: {
        status: CiStatus.Queued,
    },
    [GitlabJobStatus.Pending]: {
        status: CiStatus.Queued,
    },
    [GitlabJobStatus.Scheduled]: {
        status: CiStatus.Queued,
    },
    [GitlabJobStatus.Running]: {
        status: CiStatus.Running,
    },
    /** Still stopping, so it hasn't completed yet. */
    [GitlabJobStatus.Canceling]: {
        status: CiStatus.Running,
    },
    [GitlabJobStatus.Success]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Success,
    },
    [GitlabJobStatus.Failed]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Failure,
    },
    [GitlabJobStatus.Canceled]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Cancelled,
    },
    [GitlabJobStatus.Skipped]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Skipped,
    },
    /**
     * Not queued: nothing will start it until someone acts, so a caller waiting for completion
     * would wait forever. A required manual job blocks the pipeline, so it fails the check.
     */
    [GitlabJobStatus.Manual]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.ActionRequired,
    },
};

/** The conclusion of a job that's allowed to fail, for the statuses where that changes it. */
const allowedFailureConclusions: Readonly<Partial<Record<GitlabJobStatus, CiConclusion>>> = {
    /** GitLab shows a failed job that's allowed to fail as a warning, not a failure. */
    [GitlabJobStatus.Failed]: CiConclusion.Neutral,
    [GitlabJobStatus.Manual]: CiConclusion.Skipped,
};

/**
 * GitLab's merge request `detailed_merge_status` values. Each is also the lowercase `identifier` of
 * the GraphQL mergeability check that reports it, except for the ones that only say GitLab is still
 * checking.
 *
 * @category Internal
 */
export enum GitlabDetailedMergeStatus {
    Unchecked = 'unchecked',
    Checking = 'checking',
    Preparing = 'preparing',
    ApprovalsSyncing = 'approvals_syncing',
    Mergeable = 'mergeable',
    CiMustPass = 'ci_must_pass',
    CiStillRunning = 'ci_still_running',
    StatusChecksMustPass = 'status_checks_must_pass',
    SecurityPolicyPipelineCheck = 'security_policy_pipeline_check',
    NotApproved = 'not_approved',
    RequestedChanges = 'requested_changes',
    DiscussionsNotResolved = 'discussions_not_resolved',
    Conflict = 'conflict',
    NeedRebase = 'need_rebase',
    DraftStatus = 'draft_status',
    NotOpen = 'not_open',
    CommitsStatus = 'commits_status',
    MergeRequestBlocked = 'merge_request_blocked',
    MergeTime = 'merge_time',
    JiraAssociationMissing = 'jira_association_missing',
    TitleRegex = 'title_regex',
    LockedPaths = 'locked_paths',
    LockedLfsFiles = 'locked_lfs_files',
    SecurityPolicyViolations = 'security_policy_violations',
}

/** `undefined` for statuses that don't block: mergeable, or GitLab still checking. */
const detailedMergeStatusBlockers: Readonly<
    Record<GitlabDetailedMergeStatus, MergeBlocker | undefined>
> = {
    [GitlabDetailedMergeStatus.Unchecked]: undefined,
    [GitlabDetailedMergeStatus.Checking]: undefined,
    [GitlabDetailedMergeStatus.Preparing]: undefined,
    [GitlabDetailedMergeStatus.ApprovalsSyncing]: undefined,
    [GitlabDetailedMergeStatus.Mergeable]: undefined,
    [GitlabDetailedMergeStatus.CiMustPass]: MergeBlocker.Checks,
    [GitlabDetailedMergeStatus.CiStillRunning]: MergeBlocker.ChecksPending,
    [GitlabDetailedMergeStatus.StatusChecksMustPass]: MergeBlocker.Checks,
    [GitlabDetailedMergeStatus.SecurityPolicyPipelineCheck]: MergeBlocker.Checks,
    [GitlabDetailedMergeStatus.NotApproved]: MergeBlocker.Reviews,
    [GitlabDetailedMergeStatus.RequestedChanges]: MergeBlocker.Reviews,
    [GitlabDetailedMergeStatus.DiscussionsNotResolved]: MergeBlocker.UnresolvedThreads,
    [GitlabDetailedMergeStatus.Conflict]: MergeBlocker.Conflicts,
    [GitlabDetailedMergeStatus.NeedRebase]: MergeBlocker.BehindBase,
    [GitlabDetailedMergeStatus.DraftStatus]: MergeBlocker.Draft,
    [GitlabDetailedMergeStatus.NotOpen]: MergeBlocker.NotOpen,
    /** The source branch is gone or has no commits. */
    [GitlabDetailedMergeStatus.CommitsStatus]: MergeBlocker.NotOpen,
    [GitlabDetailedMergeStatus.MergeRequestBlocked]: MergeBlocker.Policy,
    [GitlabDetailedMergeStatus.MergeTime]: MergeBlocker.Policy,
    [GitlabDetailedMergeStatus.JiraAssociationMissing]: MergeBlocker.Policy,
    [GitlabDetailedMergeStatus.TitleRegex]: MergeBlocker.Policy,
    [GitlabDetailedMergeStatus.LockedPaths]: MergeBlocker.Policy,
    [GitlabDetailedMergeStatus.LockedLfsFiles]: MergeBlocker.Policy,
    [GitlabDetailedMergeStatus.SecurityPolicyViolations]: MergeBlocker.Policy,
};

/**
 * Converts a GitLab user to a {@link ForgeUser}.
 *
 * @category Internal
 */
export function mapGitlabUser(user: Readonly<typeof gitlabUserShape.runtimeType>) {
    return {
        username: user.username,
        displayName: user.bot ? '' : user.name,
        avatarUrl: user.avatar_url || '',
        profileUrl: user.web_url,
        isBot: !!user.bot,
    } satisfies ForgeUser;
}

/**
 * Converts GitLab's merge request `state` to a {@link PullRequestState}. States GitLab adds later
 * count as open.
 *
 * @category Internal
 */
export function mapGitlabMergeRequestState(state: string) {
    return check.isEnumValue(state, GitlabMergeRequestState)
        ? pullRequestStates[state]
        : PullRequestState.Open;
}

/**
 * Converts GitLab labels with their details to {@link Label}s.
 *
 * @category Internal
 */
export function mapGitlabLabels(
    labels: ReadonlyArray<Readonly<typeof gitlabLabelShape.runtimeType>>,
) {
    return labels.map((label): Label => {
        return {
            name: label.name,
            color: normalizeLabelColor(label.color),
        };
    });
}

/**
 * The `group/subgroup/project` part of a merge request reference like `group/subgroup/project!5`.
 *
 * @category Internal
 */
export function parseGitlabReferenceProjectPath(reference: string) {
    return reference.slice(0, reference.lastIndexOf('!'));
}

/**
 * Reads the repo out of a merge request reference like `group/subgroup/project!5`.
 *
 * @category Internal
 */
export function parseGitlabReferenceRepo({
    reference,
    host,
}: Readonly<{
    reference: string;
    host: string;
}>) {
    return assertWrap.isDefined(
        splitRepoPath({
            path: parseGitlabReferenceProjectPath(reference),
            host,
        }),
    );
}

/**
 * Converts a GitLab merge request to a {@link PullRequest}. `baseSha` and `mergeBaseSha` are
 * `undefined` without `diff_refs`, which only the single merge request endpoint returns.
 *
 * @category Internal
 */
export function mapGitlabMergeRequest({
    mergeRequest,
    labels,
    host,
    forkRepos,
}: Readonly<{
    mergeRequest: Readonly<
        typeof gitlabMergeRequestShape.runtimeType &
            PartialWithUndefined<
                Pick<typeof gitlabSingleMergeRequestShape.runtimeType, 'diff_refs'>
            >
    >;
    /** GitLab's single merge request endpoint only names labels, so they're passed separately. */
    labels: ReadonlyArray<Readonly<typeof gitlabLabelShape.runtimeType>>;
    host: string;
    /** The repo of each fork that a merge request's source branch is in, by GitLab project id. */
    forkRepos: Readonly<Partial<Record<number, RepoRef>>>;
}>) {
    const state = mapGitlabMergeRequestState(mergeRequest.state);
    const baseRepo = parseGitlabReferenceRepo({
        reference: mergeRequest.references.full,
        host,
    });
    const isCrossRepository = mergeRequest.source_project_id !== mergeRequest.target_project_id;
    const closedAt =
        state === PullRequestState.Open
            ? undefined
            : mergeRequest.closed_at || mergeRequest.merged_at;

    return {
        number: mergeRequest.iid,
        url: mergeRequest.web_url,
        title: mergeRequest.title,
        body: mergeRequest.description || '',
        author: mapGitlabUser(mergeRequest.author),
        state,
        assignees: mergeRequest.assignees.map(mapGitlabUser),
        labels: mapGitlabLabels(labels),
        baseRepo,
        headRepo: isCrossRepository
            ? mergeRequest.source_project_id == undefined
                ? undefined
                : forkRepos[mergeRequest.source_project_id]
            : baseRepo,
        baseBranch: mergeRequest.target_branch,
        headBranch: mergeRequest.source_branch,
        headSha: mergeRequest.sha || '',
        baseSha: mergeRequest.diff_refs?.start_sha,
        mergeBaseSha: mergeRequest.diff_refs?.base_sha,
        headRef: `merge-requests/${mergeRequest.iid}/head`,
        isDraft: mergeRequest.draft,
        isCrossRepository,
        createdAt: createUtcFullDate(mergeRequest.created_at),
        updatedAt: createUtcFullDate(mergeRequest.updated_at),
        closedAt: closedAt ? createUtcFullDate(closedAt) : undefined,
        mergedAt: mergeRequest.merged_at ? createUtcFullDate(mergeRequest.merged_at) : undefined,
        mergedBy:
            state === PullRequestState.Merged && mergeRequest.merge_user
                ? mapGitlabUser(mergeRequest.merge_user)
                : undefined,
    } satisfies PullRequest;
}

/**
 * The {@link MergeBlocker} for a `detailed_merge_status` value or a mergeability check identifier.
 * Values GitLab adds later give {@link MergeBlocker.Unknown}. A failed `ci_must_pass` gives
 * {@link MergeBlocker.ChecksPending} when the head pipeline is still running, since that check
 * reports both the same way.
 *
 * @category Internal
 */
export function findGitlabMergeBlocker({
    status,
    pipelineStatus,
}: Readonly<{
    status: string;
    /** The head pipeline's status, in any case. `undefined` without a pipeline. */
    pipelineStatus: string | undefined;
}>) {
    if (!check.isEnumValue(status, GitlabDetailedMergeStatus)) {
        return MergeBlocker.Unknown;
    }

    const pipelineBlocker = pipelineStatus
        ? checkStateMergeBlockers[
              rollUpCheckState(
                  mapGitlabCiOutcome({
                      status: pipelineStatus.toLowerCase(),
                  }),
              )
          ]
        : undefined;

    return status === GitlabDetailedMergeStatus.CiMustPass && pipelineBlocker
        ? pipelineBlocker
        : detailedMergeStatusBlockers[status];
}

/**
 * Builds a merge request's {@link MergeStatus} from its `detailed_merge_status`, which names only
 * the first blocker GitLab finds, plus the identifiers of its failed GraphQL mergeability checks,
 * which name all of them.
 *
 * @category Internal
 */
export function mapGitlabMergeStatus({
    detailedMergeStatus,
    failedCheckIdentifiers,
    pipelineStatus,
}: Readonly<{
    detailedMergeStatus: string;
    /** Lowercase, like `detailedMergeStatus`. */
    failedCheckIdentifiers: ReadonlyArray<string>;
    pipelineStatus: string | undefined;
}>) {
    const blockers = [
        detailedMergeStatus,
        ...failedCheckIdentifiers,
    ]
        .map((status) => {
            return findGitlabMergeBlocker({
                status,
                pipelineStatus,
            });
        })
        .filter(check.isDefined);

    return createMergeStatus({
        canMerge:
            detailedMergeStatus === GitlabDetailedMergeStatus.Mergeable
                ? true
                : blockers.length
                  ? false
                  : undefined,
        blockers,
    });
}

/**
 * Converts a CI job or pipeline status to a {@link CiStatus} and {@link CiConclusion}. A failed job
 * that's allowed to fail is {@link CiConclusion.Neutral}, and a manual job that's allowed to fail is
 * {@link CiConclusion.Skipped}, since nothing depends on it running. Statuses GitLab adds later
 * count as queued.
 *
 * @category Internal
 */
export function mapGitlabCiOutcome({
    status,
    allow_failure = false,
}: Readonly<{status: string; allow_failure?: boolean | undefined}>): {
    status: CiStatus;
    conclusion: CiConclusion | undefined;
} {
    if (!check.isEnumValue(status, GitlabJobStatus)) {
        return {
            status: CiStatus.Queued,
            conclusion: undefined,
        };
    }
    const outcome = jobCiOutcomes[status];

    return {
        status: outcome.status,
        conclusion: allow_failure
            ? allowedFailureConclusions[status] || outcome.conclusion
            : outcome.conclusion,
    };
}

/**
 * Converts a pipeline's jobs to {@link Check}s. Statuses GitLab adds later count as pending.
 *
 * @category Internal
 */
export function mapGitlabJobs(jobs: ReadonlyArray<Readonly<typeof gitlabJobShape.runtimeType>>) {
    return jobs.map((job): Check => {
        return {
            name: job.name,
            workflowName: undefined,
            isRequired: false,
            state: rollUpCheckState(mapGitlabCiOutcome(job)),
            ...mapGitlabCiOutcome(job),
            description: '',
            url: job.web_url,
            startedAt: job.started_at ? createUtcFullDate(job.started_at) : undefined,
            ciRunId: String(job.pipeline.id),
        };
    });
}
