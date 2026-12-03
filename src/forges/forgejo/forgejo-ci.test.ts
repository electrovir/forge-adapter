// cspell:ignore prettyref
import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {mapForgejoCiJob, mapForgejoCiRun, mapForgejoCiStatus} from './forgejo-ci.js';

describe(mapForgejoCiStatus.name, () => {
    it('maps every status, counting unknown ones as queued', () => {
        assert.deepEquals(
            [
                'unknown',
                'waiting',
                'blocked',
                'running',
                'success',
                'failure',
                'cancelled',
                'skipped',
                'brand-new',
            ].map((status) => mapForgejoCiStatus(status)),
            [
                {
                    status: CiStatus.Queued,
                },
                {
                    status: CiStatus.Queued,
                },
                {
                    status: CiStatus.Queued,
                },
                {
                    status: CiStatus.Running,
                },
                {
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Success,
                },
                {
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Failure,
                },
                {
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Cancelled,
                },
                {
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Skipped,
                },
                {
                    status: CiStatus.Queued,
                },
            ].map(({status, conclusion}) => {
                return {
                    status,
                    conclusion,
                };
            }),
        );
    });
});

describe(mapForgejoCiRun.name, () => {
    it('maps a run, leaving the branch out for pull request refs', () => {
        const run = {
            id: 42,
            workflow_id: 'tests.yml',
            commit_sha: 'abc123',
            prettyref: 'main',
            status: 'success',
            html_url: 'https://codeberg.example.com/example-owner/example-repo/actions/runs/3',
            created: '2026-11-01T10:00:00Z',
            started: '2026-11-01T10:00:05Z',
        };

        assert.deepEquals(
            [
                mapForgejoCiRun(run),
                mapForgejoCiRun({
                    ...run,
                    prettyref: '#7',
                    started: null,
                }),
                mapForgejoCiRun({
                    ...run,
                    prettyref: '',
                }),
            ].map((mapped) => {
                return {
                    id: mapped.id,
                    workflow: mapped.workflow,
                    headBranch: mapped.headBranch,
                    conclusion: mapped.conclusion,
                    startedAt: mapped.startedAt,
                };
            }),
            [
                {
                    id: '42',
                    workflow: 'tests.yml',
                    headBranch: 'main',
                    conclusion: CiConclusion.Success,
                    startedAt: createUtcFullDate('2026-11-01T10:00:05Z'),
                },
                {
                    id: '42',
                    workflow: 'tests.yml',
                    headBranch: undefined,
                    conclusion: CiConclusion.Success,
                    startedAt: undefined,
                },
                {
                    id: '42',
                    workflow: 'tests.yml',
                    headBranch: undefined,
                    conclusion: CiConclusion.Success,
                    startedAt: createUtcFullDate('2026-11-01T10:00:05Z'),
                },
            ],
        );
    });
});

describe(mapForgejoCiJob.name, () => {
    it('maps a job, with an empty url when the server omits it', () => {
        const job = {
            id: 7,
            run_id: 42,
            name: 'test',
            status: 'failure',
            html_url: null,
        };

        assert.deepEquals(
            [
                mapForgejoCiJob(job),
                mapForgejoCiJob({
                    ...job,
                    html_url:
                        'https://codeberg.example.com/example-owner/example-repo/actions/runs/3/jobs/0',
                }),
            ],
            [
                {
                    id: '7',
                    ciRunId: '42',
                    name: 'test',
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Failure,
                    url: '',
                    startedAt: undefined,
                    completedAt: undefined,
                },
                {
                    id: '7',
                    ciRunId: '42',
                    name: 'test',
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Failure,
                    url: 'https://codeberg.example.com/example-owner/example-repo/actions/runs/3/jobs/0',
                    startedAt: undefined,
                    completedAt: undefined,
                },
            ],
        );
    });
});
