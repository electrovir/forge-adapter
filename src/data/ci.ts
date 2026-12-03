import {fullDateShape} from 'date-vir';
import {defineShape, enumShape, optionalShape} from 'object-shape-tester';

/**
 * Where a CI run, job, or check stands.
 *
 * @category Internal
 */
export enum CiStatus {
    /**
     * Not started yet, such as waiting for a runner. A GitLab manual job, which only a person can
     * start, is `Completed` instead: `CiConclusion.ActionRequired` when it blocks the pipeline, and
     * `CiConclusion.Skipped` when it's allowed to fail.
     */
    Queued = 'queued',
    Running = 'running',
    Completed = 'completed',
}

/**
 * How a completed CI run, job, or check ended.
 *
 * @category Internal
 */
export enum CiConclusion {
    Success = 'success',
    /** Includes failing to start. */
    Failure = 'failure',
    Cancelled = 'cancelled',
    TimedOut = 'timed_out',
    Skipped = 'skipped',
    /** Finished without passing or failing, including GitHub's stale checks. */
    Neutral = 'neutral',
    /**
     * Stopped until someone acts on it, such as a blocking manual job or a deployment approval. A
     * check with this conclusion counts as failing.
     */
    ActionRequired = 'action_required',
}

/**
 * Shape definition for {@link CiRun}.
 *
 * @category Internal
 */
export const ciRunShape = defineShape({
    /** Opaque. Only pass it back to the same forge. */
    id: '',
    /**
     * The value that `listCiRuns({workflow})` matches: the workflow's file name, such as
     * `tests.yml`, on GitHub, Gitea, and Forgejo, and the pipeline's name on GitLab. Empty when
     * there is none.
     */
    workflow: '',
    /** `undefined` for runs not triggered from a branch, such as a tag push. */
    headBranch: optionalShape('', {
        alsoUndefined: true,
    }),
    headSha: '',
    status: enumShape(CiStatus),
    /** `undefined` until the run completes. */
    conclusion: optionalShape(enumShape(CiConclusion), {
        alsoUndefined: true,
    }),
    /** The run's web page. */
    url: '',
    createdAt: fullDateShape,
    /** `undefined` until the run starts. */
    startedAt: optionalShape(fullDateShape, {
        alsoUndefined: true,
    }),
});

/**
 * One run of a CI workflow: a GitHub, Gitea, or Forgejo Actions run, or a GitLab pipeline.
 *
 * @category Internal
 */
export type CiRun = typeof ciRunShape.runtimeType;

/**
 * Shape definition for {@link CiJob}.
 *
 * @category Internal
 */
export const ciJobShape = defineShape({
    /** Opaque. Only pass it back to the same forge. */
    id: '',
    /** The {@link CiRun.id} of the run this job belongs to. */
    ciRunId: '',
    name: '',
    status: enumShape(CiStatus),
    /** `undefined` until the job completes. */
    conclusion: optionalShape(enumShape(CiConclusion), {
        alsoUndefined: true,
    }),
    /** The job's web page. */
    url: '',
    /** `undefined` until the job starts. */
    startedAt: optionalShape(fullDateShape, {
        alsoUndefined: true,
    }),
    /** `undefined` until the job completes. */
    completedAt: optionalShape(fullDateShape, {
        alsoUndefined: true,
    }),
});

/**
 * One job in a {@link CiRun}.
 *
 * @category Internal
 */
export type CiJob = typeof ciJobShape.runtimeType;

/**
 * Extracts a workflow's file name from a path that may include its directories and the ref it ran
 * at, such as `.github/workflows/tests.yml@refs/heads/main`. Returns `tests.yml` for that.
 *
 * @category Util
 */
export function extractWorkflowFileName(path: string) {
    return path.split('@')[0]?.split('/').at(-1) || '';
}
