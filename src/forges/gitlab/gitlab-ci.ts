import {createUtcFullDate} from 'date-vir';
import {defineShape, nullableShape} from 'object-shape-tester';
import {type CiJob, type CiRun} from '../../data/ci.js';
import {type gitlabJobShape, mapGitlabCiOutcome} from './gitlab-merge-request.js';

/**
 * Shape definition for a GitLab pipeline in a project's pipeline list.
 *
 * @category Internal
 */
export const gitlabPipelineShape = defineShape({
    id: 0,
    status: '',
    /** A branch or tag name, or `refs/merge-requests/<iid>/head` for a merge request pipeline. */
    ref: '',
    sha: '',
    /** `null` without a custom name, and missing before GitLab 15.11. */
    name: nullableShape(''),
    web_url: '',
    created_at: '',
});

/**
 * Converts a GitLab pipeline to a {@link CiRun}. The list endpoint leaves out when a pipeline
 * started, and doesn't say whether `ref` is a branch or a tag, so `startedAt` is always `undefined`
 * and a tag pipeline's `headBranch` is the tag name. Merge request pipelines have no `headBranch`.
 *
 * @category Internal
 */
export function mapGitlabPipeline(pipeline: Readonly<typeof gitlabPipelineShape.runtimeType>) {
    return {
        id: String(pipeline.id),
        workflow: pipeline.name || '',
        headBranch: pipeline.ref.startsWith('refs/') ? undefined : pipeline.ref,
        headSha: pipeline.sha,
        ...mapGitlabCiOutcome(pipeline),
        url: pipeline.web_url,
        createdAt: createUtcFullDate(pipeline.created_at),
        startedAt: undefined,
    } satisfies CiRun;
}

/**
 * Converts a GitLab job to a {@link CiJob}.
 *
 * @category Internal
 */
export function mapGitlabCiJob(job: Readonly<typeof gitlabJobShape.runtimeType>) {
    return {
        id: String(job.id),
        ciRunId: String(job.pipeline.id),
        name: job.name,
        ...mapGitlabCiOutcome(job),
        url: job.web_url,
        startedAt: job.started_at ? createUtcFullDate(job.started_at) : undefined,
        completedAt: job.finished_at ? createUtcFullDate(job.finished_at) : undefined,
    } satisfies CiJob;
}
