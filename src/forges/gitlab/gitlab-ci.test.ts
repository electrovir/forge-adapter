import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {mapGitlabCiJob, mapGitlabPipeline} from './gitlab-ci.js';
import {createGitlabJob, createGitlabPipeline} from './gitlab-responses.mock.js';

describe(mapGitlabPipeline.name, () => {
    it('converts a pipeline', () => {
        assert.deepEquals(mapGitlabPipeline(createGitlabPipeline()), {
            id: '700',
            workflow: 'Release checks',
            headBranch: 'main',
            headSha: 'abc123',
            status: CiStatus.Completed,
            conclusion: CiConclusion.Success,
            url: 'https://gitlab.example.com/example-owner/example-repo/-/pipelines/700',
            createdAt: createUtcFullDate('2026-10-31T12:00:00.000Z'),
            startedAt: undefined,
        });
    });
    it('has no name or branch for an unnamed merge request pipeline', () => {
        const run = mapGitlabPipeline(
            createGitlabPipeline({
                name: null,
                ref: 'refs/merge-requests/5/head',
                status: 'running',
            }),
        );

        assert.deepEquals(
            {
                workflow: run.workflow,
                headBranch: run.headBranch,
                status: run.status,
                conclusion: run.conclusion,
            },
            {
                workflow: '',
                headBranch: undefined,
                status: CiStatus.Running,
                conclusion: undefined,
            },
        );
    });
});

describe(mapGitlabCiJob.name, () => {
    it('converts a finished job', () => {
        assert.deepEquals(mapGitlabCiJob(createGitlabJob()), {
            id: '900',
            ciRunId: '700',
            name: 'test',
            status: CiStatus.Completed,
            conclusion: CiConclusion.Success,
            url: 'https://gitlab.example.com/example-owner/example-repo/-/jobs/900',
            startedAt: createUtcFullDate('2026-10-31T12:01:00.000Z'),
            completedAt: createUtcFullDate('2026-10-31T12:02:00.000Z'),
        });
    });
    it('has no times for a job that has not started', () => {
        const job = mapGitlabCiJob(
            createGitlabJob({
                status: 'pending',
                started_at: null,
                finished_at: null,
            }),
        );

        assert.deepEquals(
            [
                job.startedAt,
                job.completedAt,
                job.status,
            ],
            [
                undefined,
                undefined,
                CiStatus.Queued,
            ],
        );
    });
});
