import {check} from '@augment-vir/assert';
import {createUtcFullDate} from 'date-vir';
import {defineShape, nullableShape} from 'object-shape-tester';
import {
    CiConclusion,
    CiStatus,
    extractWorkflowFileName,
    type CiJob,
    type CiRun,
} from '../../data/ci.js';

/**
 * A Gitea Actions run or job `status`: GitHub's names, which Gitea Actions copied.
 *
 * @category Internal
 */
export enum GiteaActionStatus {
    Requested = 'requested',
    Pending = 'pending',
    Queued = 'queued',
    Waiting = 'waiting',
    InProgress = 'in_progress',
    Completed = 'completed',
}

/**
 * A Gitea Actions run or job `conclusion`.
 *
 * @category Internal
 */
export enum GiteaActionConclusion {
    Success = 'success',
    Failure = 'failure',
    Cancelled = 'cancelled',
    Skipped = 'skipped',
}

const ciStatusesByGiteaStatus: Readonly<Record<GiteaActionStatus, CiStatus>> = {
    [GiteaActionStatus.Requested]: CiStatus.Queued,
    [GiteaActionStatus.Pending]: CiStatus.Queued,
    [GiteaActionStatus.Queued]: CiStatus.Queued,
    [GiteaActionStatus.Waiting]: CiStatus.Queued,
    [GiteaActionStatus.InProgress]: CiStatus.Running,
    [GiteaActionStatus.Completed]: CiStatus.Completed,
};

const ciConclusionsByGiteaConclusion: Readonly<Record<GiteaActionConclusion, CiConclusion>> = {
    [GiteaActionConclusion.Success]: CiConclusion.Success,
    [GiteaActionConclusion.Failure]: CiConclusion.Failure,
    [GiteaActionConclusion.Cancelled]: CiConclusion.Cancelled,
    [GiteaActionConclusion.Skipped]: CiConclusion.Skipped,
};

/**
 * Converts the `status` and `conclusion` of a Gitea run or job. A status this doesn't know counts
 * as queued, and a completed one with a conclusion it doesn't know counts as neutral.
 *
 * @category Internal
 */
export function mapGiteaCiStatus({
    status,
    conclusion,
}: Readonly<{
    status: string;
    conclusion?: string | null | undefined;
}>) {
    const ciStatus = check.isEnumValue(status, GiteaActionStatus)
        ? ciStatusesByGiteaStatus[status]
        : CiStatus.Queued;

    return {
        status: ciStatus,
        conclusion:
            ciStatus === CiStatus.Completed
                ? check.isEnumValue(conclusion, GiteaActionConclusion)
                    ? ciConclusionsByGiteaConclusion[conclusion]
                    : CiConclusion.Neutral
                : undefined,
    };
}

/**
 * Converts a Gitea or Forgejo time. Both send an unset time as an empty string, `null`, or the zero
 * time.
 *
 * @category Internal
 */
export function mapOptionalCiDate(time: string | null | undefined) {
    return time && !time.startsWith('0001-') ? createUtcFullDate(time) : undefined;
}

/**
 * Shape definition for a Gitea `ActionWorkflowRun`.
 *
 * @category Internal
 */
export const giteaCiRunShape = defineShape({
    id: 0,
    /** The workflow file's name and the ref it ran at, such as `tests.yml@refs/heads/main`. */
    path: '',
    head_branch: nullableShape(''),
    head_sha: '',
    status: '',
    conclusion: nullableShape(''),
    html_url: '',
    created_at: '',
    started_at: nullableShape(''),
});

/**
 * Shape definition for a page of Gitea `ActionWorkflowRun`s.
 *
 * @category Internal
 */
export const giteaCiRunPageShape = defineShape({
    workflow_runs: nullableShape([
        giteaCiRunShape,
    ]),
});

/**
 * Converts a Gitea `ActionWorkflowRun` to a {@link CiRun}.
 *
 * @category Internal
 */
export function mapGiteaCiRun(run: Readonly<typeof giteaCiRunShape.runtimeType>) {
    return {
        id: String(run.id),
        workflow: extractWorkflowFileName(run.path),
        headBranch: run.head_branch || undefined,
        headSha: run.head_sha,
        ...mapGiteaCiStatus(run),
        url: run.html_url,
        createdAt: createUtcFullDate(run.created_at),
        startedAt: mapOptionalCiDate(run.started_at),
    } satisfies CiRun;
}

/**
 * Shape definition for a Gitea `ActionWorkflowJob`.
 *
 * @category Internal
 */
export const giteaCiJobShape = defineShape({
    id: 0,
    run_id: 0,
    name: '',
    status: '',
    conclusion: nullableShape(''),
    html_url: '',
    started_at: nullableShape(''),
    completed_at: nullableShape(''),
});

/**
 * Shape definition for a page of Gitea `ActionWorkflowJob`s.
 *
 * @category Internal
 */
export const giteaCiJobPageShape = defineShape({
    jobs: nullableShape([
        giteaCiJobShape,
    ]),
});

/**
 * Converts a Gitea `ActionWorkflowJob` to a {@link CiJob}.
 *
 * @category Internal
 */
export function mapGiteaCiJob(job: Readonly<typeof giteaCiJobShape.runtimeType>) {
    return {
        id: String(job.id),
        ciRunId: String(job.run_id),
        name: job.name,
        ...mapGiteaCiStatus(job),
        url: job.html_url,
        startedAt: mapOptionalCiDate(job.started_at),
        completedAt: mapOptionalCiDate(job.completed_at),
    } satisfies CiJob;
}
