import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {mapGiteaCiJob, mapGiteaCiRun, mapGiteaCiStatus, mapOptionalCiDate} from './gitea-ci.js';

describe(mapGiteaCiStatus.name, () => {
    it('maps every status and keeps the conclusion only for completed ones', () => {
        assert.deepEquals(
            [
                'requested',
                'pending',
                'queued',
                'waiting',
                'in_progress',
                'brand-new',
            ].map((status) => {
                return mapGiteaCiStatus({
                    status,
                    conclusion: 'success',
                });
            }),
            [
                CiStatus.Queued,
                CiStatus.Queued,
                CiStatus.Queued,
                CiStatus.Queued,
                CiStatus.Running,
                CiStatus.Queued,
            ].map((status) => {
                return {
                    status,
                    conclusion: undefined,
                };
            }),
        );
    });
    it('maps every conclusion of a completed run, counting unknown ones as neutral', () => {
        assert.deepEquals(
            [
                'success',
                'failure',
                'cancelled',
                'skipped',
                'brand-new',
                undefined,
                null,
            ].map((conclusion) => {
                return mapGiteaCiStatus({
                    status: 'completed',
                    conclusion,
                }).conclusion;
            }),
            [
                CiConclusion.Success,
                CiConclusion.Failure,
                CiConclusion.Cancelled,
                CiConclusion.Skipped,
                CiConclusion.Neutral,
                CiConclusion.Neutral,
                CiConclusion.Neutral,
            ],
        );
    });
});

describe(mapOptionalCiDate.name, () => {
    it('treats every way Gitea says a time is unset as undefined', () => {
        assert.deepEquals(
            [
                '',
                null,
                undefined,
                '0001-01-01T00:00:00Z',
                '2026-11-01T10:00:00Z',
            ].map((time) => mapOptionalCiDate(time)),
            [
                undefined,
                undefined,
                undefined,
                undefined,
                createUtcFullDate('2026-11-01T10:00:00Z'),
            ],
        );
    });
});

describe(mapGiteaCiRun.name, () => {
    it('maps a run, leaving the branch and start time out when it has none', () => {
        assert.deepEquals(
            [
                mapGiteaCiRun({
                    id: 42,
                    path: 'tests.yml@refs/heads/main',
                    head_branch: 'main',
                    head_sha: 'abc123',
                    status: 'completed',
                    conclusion: 'failure',
                    html_url: 'https://gitea.example.com/example-owner/example-repo/actions/runs/3',
                    created_at: '2026-11-01T10:00:00Z',
                    started_at: '2026-11-01T10:00:05Z',
                }),
                mapGiteaCiRun({
                    id: 43,
                    path: 'tests.yml@refs/tags/v1',
                    head_sha: 'def456',
                    status: 'queued',
                    html_url: 'https://gitea.example.com/example-owner/example-repo/actions/runs/4',
                    created_at: '2026-11-01T11:00:00Z',
                }),
            ],
            [
                {
                    id: '42',
                    workflow: 'tests.yml',
                    headBranch: 'main',
                    headSha: 'abc123',
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Failure,
                    url: 'https://gitea.example.com/example-owner/example-repo/actions/runs/3',
                    createdAt: createUtcFullDate('2026-11-01T10:00:00Z'),
                    startedAt: createUtcFullDate('2026-11-01T10:00:05Z'),
                },
                {
                    id: '43',
                    workflow: 'tests.yml',
                    headBranch: undefined,
                    headSha: 'def456',
                    status: CiStatus.Queued,
                    conclusion: undefined,
                    url: 'https://gitea.example.com/example-owner/example-repo/actions/runs/4',
                    createdAt: createUtcFullDate('2026-11-01T11:00:00Z'),
                    startedAt: undefined,
                },
            ],
        );
    });
});

describe(mapGiteaCiJob.name, () => {
    it('maps a job with its times', () => {
        assert.deepEquals(
            mapGiteaCiJob({
                id: 7,
                run_id: 42,
                name: 'test',
                status: 'completed',
                conclusion: 'success',
                html_url:
                    'https://gitea.example.com/example-owner/example-repo/actions/runs/3/jobs/0',
                started_at: '2026-11-01T10:00:05Z',
                completed_at: '2026-11-01T10:01:00Z',
            }),
            {
                id: '7',
                ciRunId: '42',
                name: 'test',
                status: CiStatus.Completed,
                conclusion: CiConclusion.Success,
                url: 'https://gitea.example.com/example-owner/example-repo/actions/runs/3/jobs/0',
                startedAt: createUtcFullDate('2026-11-01T10:00:05Z'),
                completedAt: createUtcFullDate('2026-11-01T10:01:00Z'),
            },
        );
    });
});
