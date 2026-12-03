// cspell:ignore prettyref
import {check} from '@augment-vir/assert';
import {createUtcFullDate} from 'date-vir';
import {defineShape, nullableShape} from 'object-shape-tester';
import {CiConclusion, CiStatus, type CiJob, type CiRun} from '../../data/ci.js';
import {mapOptionalCiDate} from '../gitea/gitea-ci.js';

/**
 * A Forgejo Actions run or job `status`. Unlike Gitea's, it holds the conclusion too.
 *
 * @category Internal
 */
export enum ForgejoActionStatus {
    Unknown = 'unknown',
    Waiting = 'waiting',
    Blocked = 'blocked',
    Running = 'running',
    Success = 'success',
    Failure = 'failure',
    Cancelled = 'cancelled',
    Skipped = 'skipped',
}

const ciStatusesByForgejoStatus: Readonly<
    Record<
        ForgejoActionStatus,
        Readonly<{
            status: CiStatus;
            conclusion?: CiConclusion;
        }>
    >
> = {
    [ForgejoActionStatus.Unknown]: {
        status: CiStatus.Queued,
    },
    [ForgejoActionStatus.Waiting]: {
        status: CiStatus.Queued,
    },
    /** Waiting for a job it needs, or for approval of a fork's pull request. */
    [ForgejoActionStatus.Blocked]: {
        status: CiStatus.Queued,
    },
    [ForgejoActionStatus.Running]: {
        status: CiStatus.Running,
    },
    [ForgejoActionStatus.Success]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Success,
    },
    [ForgejoActionStatus.Failure]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Failure,
    },
    [ForgejoActionStatus.Cancelled]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Cancelled,
    },
    [ForgejoActionStatus.Skipped]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Skipped,
    },
};

/**
 * Converts the `status` of a Forgejo run or job. A status this doesn't know counts as queued.
 *
 * @category Internal
 */
export function mapForgejoCiStatus(status: string) {
    const mapped =
        ciStatusesByForgejoStatus[
            check.isEnumValue(status, ForgejoActionStatus) ? status : ForgejoActionStatus.Unknown
        ];

    return {
        status: mapped.status,
        conclusion: mapped.conclusion,
    };
}

/**
 * Shape definition for a Forgejo `ActionRun`.
 *
 * @category Internal
 */
export const forgejoCiRunShape = defineShape({
    /** The same id as `GITHUB_RUN_ID` in the workflow. Not the `index_in_repo` in the web URL. */
    id: 0,
    workflow_id: '',
    commit_sha: '',
    /** The ref's short name, or `#` and the number of a pull request. */
    prettyref: '',
    status: '',
    html_url: '',
    created: '',
    started: nullableShape(''),
});

/**
 * Shape definition for a page of Forgejo `ActionRun`s.
 *
 * @category Internal
 */
export const forgejoCiRunPageShape = defineShape({
    workflow_runs: nullableShape([
        forgejoCiRunShape,
    ]),
});

/**
 * Converts a Forgejo `ActionRun` to a {@link CiRun}. The API reports a ref's short name without
 * saying whether it's a branch, so a tag push reports the tag as `headBranch`.
 *
 * @category Internal
 */
export function mapForgejoCiRun(run: Readonly<typeof forgejoCiRunShape.runtimeType>) {
    return {
        id: String(run.id),
        workflow: run.workflow_id,
        headBranch: run.prettyref.startsWith('#') ? undefined : run.prettyref || undefined,
        headSha: run.commit_sha,
        ...mapForgejoCiStatus(run.status),
        url: run.html_url,
        createdAt: createUtcFullDate(run.created),
        startedAt: mapOptionalCiDate(run.started),
    } satisfies CiRun;
}

/**
 * Shape definition for a Forgejo `ActionRunJob`.
 *
 * @category Internal
 */
export const forgejoCiJobShape = defineShape({
    id: 0,
    run_id: 0,
    name: '',
    status: '',
    /** Missing before Forgejo 17. */
    html_url: nullableShape(''),
});

/**
 * Converts a Forgejo `ActionRunJob` to a {@link CiJob}. The API doesn't report job times.
 *
 * @category Internal
 */
export function mapForgejoCiJob(job: Readonly<typeof forgejoCiJobShape.runtimeType>) {
    return {
        id: String(job.id),
        ciRunId: String(job.run_id),
        name: job.name,
        ...mapForgejoCiStatus(job.status),
        url: job.html_url || '',
        startedAt: undefined,
        completedAt: undefined,
    } satisfies CiJob;
}
