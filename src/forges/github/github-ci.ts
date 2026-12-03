import {createUtcFullDate} from 'date-vir';
import {defineShape, enumShape, nullableShape} from 'object-shape-tester';
import {
    CiConclusion,
    CiStatus,
    extractWorkflowFileName,
    type CiJob,
    type CiRun,
} from '../../data/ci.js';

/**
 * Where a GitHub Actions run or job stands, as GitHub's REST API reports it.
 *
 * @category Internal
 */
export enum GithubRunStatus {
    Requested = 'requested',
    Queued = 'queued',
    Pending = 'pending',
    Waiting = 'waiting',
    InProgress = 'in_progress',
    Completed = 'completed',
}

/**
 * How a finished GitHub Actions run or job ended, as GitHub's REST API reports it.
 *
 * @category Internal
 */
export enum GithubRunConclusion {
    Success = 'success',
    Failure = 'failure',
    Neutral = 'neutral',
    Cancelled = 'cancelled',
    Skipped = 'skipped',
    TimedOut = 'timed_out',
    ActionRequired = 'action_required',
    Stale = 'stale',
    StartupFailure = 'startup_failure',
}

/**
 * Maps GitHub's REST statuses to {@link CiStatus}.
 *
 * @category Internal
 */
export const githubRunStatuses: Readonly<Record<GithubRunStatus, CiStatus>> = {
    [GithubRunStatus.Requested]: CiStatus.Queued,
    [GithubRunStatus.Queued]: CiStatus.Queued,
    [GithubRunStatus.Pending]: CiStatus.Queued,
    [GithubRunStatus.Waiting]: CiStatus.Queued,
    [GithubRunStatus.InProgress]: CiStatus.Running,
    [GithubRunStatus.Completed]: CiStatus.Completed,
};

/**
 * Maps GitHub's REST conclusions to {@link CiConclusion}.
 *
 * @category Internal
 */
export const githubRunConclusions: Readonly<Record<GithubRunConclusion, CiConclusion>> = {
    [GithubRunConclusion.Success]: CiConclusion.Success,
    [GithubRunConclusion.Failure]: CiConclusion.Failure,
    [GithubRunConclusion.Neutral]: CiConclusion.Neutral,
    [GithubRunConclusion.Cancelled]: CiConclusion.Cancelled,
    [GithubRunConclusion.Skipped]: CiConclusion.Skipped,
    [GithubRunConclusion.TimedOut]: CiConclusion.TimedOut,
    [GithubRunConclusion.ActionRequired]: CiConclusion.ActionRequired,
    [GithubRunConclusion.Stale]: CiConclusion.Neutral,
    [GithubRunConclusion.StartupFailure]: CiConclusion.Failure,
};

/**
 * Shape definition for a GitHub REST workflow run.
 *
 * @category Internal
 */
export const githubWorkflowRunShape = defineShape({
    id: 0,
    /**
     * The workflow file and the ref it ran at, such as
     * `.github/workflows/tests.yml@refs/heads/main`.
     */
    path: '',
    name: nullableShape(''),
    head_branch: nullableShape(''),
    head_sha: '',
    status: enumShape(GithubRunStatus),
    conclusion: nullableShape(enumShape(GithubRunConclusion)),
    html_url: '',
    created_at: '',
    run_started_at: nullableShape(''),
});

/**
 * Converts a GitHub REST workflow run to a {@link CiRun}.
 *
 * @category Internal
 */
export function mapGithubWorkflowRun(run: Readonly<typeof githubWorkflowRunShape.runtimeType>) {
    return {
        id: `${run.id}`,
        workflow: extractWorkflowFileName(run.path),
        headBranch: run.head_branch || undefined,
        headSha: run.head_sha,
        status: githubRunStatuses[run.status],
        conclusion: run.conclusion ? githubRunConclusions[run.conclusion] : undefined,
        url: run.html_url,
        createdAt: createUtcFullDate(run.created_at),
        startedAt: run.run_started_at ? createUtcFullDate(run.run_started_at) : undefined,
    } satisfies CiRun;
}

/**
 * Shape definition for a GitHub REST workflow job.
 *
 * @category Internal
 */
export const githubWorkflowJobShape = defineShape({
    id: 0,
    run_id: 0,
    name: '',
    status: enumShape(GithubRunStatus),
    conclusion: nullableShape(enumShape(GithubRunConclusion)),
    html_url: nullableShape(''),
    started_at: nullableShape(''),
    completed_at: nullableShape(''),
});

/**
 * Converts a GitHub REST workflow job to a {@link CiJob}.
 *
 * @category Internal
 */
export function mapGithubWorkflowJob(job: Readonly<typeof githubWorkflowJobShape.runtimeType>) {
    return {
        id: `${job.id}`,
        ciRunId: `${job.run_id}`,
        name: job.name,
        status: githubRunStatuses[job.status],
        conclusion: job.conclusion ? githubRunConclusions[job.conclusion] : undefined,
        url: job.html_url || '',
        startedAt: job.started_at ? createUtcFullDate(job.started_at) : undefined,
        completedAt: job.completed_at ? createUtcFullDate(job.completed_at) : undefined,
    } satisfies CiJob;
}
