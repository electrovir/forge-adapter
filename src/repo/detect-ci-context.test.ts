import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {ForgeType} from '../data/forge-type.js';
import {detectCiContext} from './detect-ci-context.js';

const actionsEnv = {
    GITHUB_SERVER_URL: 'https://forge.example.com:3000',
    GITHUB_REPOSITORY: 'example-owner/example-repo',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: 'abc123',
    GITHUB_RUN_ID: '42',
    GITHUB_WORKFLOW_REF: 'example-owner/example-repo/.github/workflows/tests.yml@refs/heads/main',
    GITHUB_WORKSPACE: '/work/example-repo',
};
const baseExpected = {
    host: 'forge.example.com:3000',
    serverUrl: 'https://forge.example.com:3000',
    repo: {
        host: 'forge.example.com:3000',
        owner: 'example-owner',
        name: 'example-repo',
    },
    ref: 'refs/heads/main',
    sha: 'abc123',
    pullRequestNumber: undefined,
    runId: '42',
    workflow: 'tests.yml',
    workspaceDir: '/work/example-repo',
    token: undefined,
};
const gitlabEnv = {
    GITLAB_CI: 'true',
    CI_SERVER_URL: 'https://gitlab.example.com',
    CI_PROJECT_PATH: 'group/subgroup/example-repo',
    CI_COMMIT_SHA: 'abc123',
    CI_COMMIT_REF_NAME: 'main',
    CI_PIPELINE_ID: '99',
    CI_PROJECT_DIR: '/builds/group/subgroup/example-repo',
};
const gitlabExpected = {
    forgeType: ForgeType.Gitlab,
    host: 'gitlab.example.com',
    serverUrl: 'https://gitlab.example.com',
    repo: {
        host: 'gitlab.example.com',
        owner: 'group/subgroup',
        name: 'example-repo',
    },
    ref: 'refs/heads/main',
    sha: 'abc123',
    pullRequestNumber: undefined,
    runId: '99',
    workflow: '',
    workspaceDir: '/builds/group/subgroup/example-repo',
    token: undefined,
};

describe(detectCiContext.name, () => {
    it('reads GitHub Actions, with the token only when mapped into the environment', () => {
        assert.deepEquals(
            detectCiContext({
                env: {
                    ...actionsEnv,
                    GITHUB_ACTIONS: 'true',
                },
            }),
            {
                ...baseExpected,
                forgeType: ForgeType.Github,
            },
        );
        assert.strictEquals(
            detectCiContext({
                env: {
                    ...actionsEnv,
                    GITHUB_ACTIONS: 'true',
                    GITHUB_TOKEN: 'fake-token',
                },
            })?.token,
            'fake-token',
        );
    });
    it('falls back to the workflow name only on Gitea and Forgejo', () => {
        const env = {
            ...actionsEnv,
            GITHUB_WORKFLOW_REF: undefined,
            GITHUB_WORKFLOW: 'tests.yml',
        };

        assert.deepEquals(
            [
                detectCiContext({
                    env: {
                        ...env,
                        GITHUB_ACTIONS: 'true',
                    },
                })?.workflow,
                detectCiContext({
                    env: {
                        ...env,
                        GITEA_ACTIONS: 'true',
                    },
                })?.workflow,
                detectCiContext({
                    env: {
                        ...env,
                        FORGEJO_ACTIONS: 'true',
                    },
                })?.workflow,
                detectCiContext({
                    env: {
                        ...env,
                        GITEA_ACTIONS: 'true',
                        GITHUB_WORKFLOW: undefined,
                    },
                })?.workflow,
            ],
            [
                '',
                'tests.yml',
                'tests.yml',
                '',
            ],
        );
    });
    it('reads the pull request number from the ref', () => {
        assert.strictEquals(
            detectCiContext({
                env: {
                    ...actionsEnv,
                    GITHUB_ACTIONS: 'true',
                    GITHUB_REF: 'refs/pull/17/merge',
                },
            })?.pullRequestNumber,
            17,
        );
    });
    it('checks the Gitea and Forgejo markers before the GitHub alias', () => {
        const giteaContext = detectCiContext({
            env: {
                ...actionsEnv,
                GITHUB_ACTIONS: 'true',
                GITEA_ACTIONS: 'true',
                GITEA_TOKEN: 'fake-gitea-token',
                GITHUB_TOKEN: 'fake-github-token',
            },
        });
        const forgejoContext = detectCiContext({
            env: {
                ...actionsEnv,
                GITHUB_ACTIONS: 'true',
                FORGEJO_ACTIONS: 'true',
                GITHUB_TOKEN: 'fake-github-token',
            },
        });

        assert.deepEquals(
            [
                giteaContext?.forgeType,
                giteaContext?.token,
                forgejoContext?.forgeType,
                forgejoContext?.token,
            ],
            [
                ForgeType.Gitea,
                'fake-gitea-token',
                ForgeType.Forgejo,
                undefined,
            ],
        );
    });
    it('returns undefined when the required variables are missing or malformed', () => {
        const markedEnv = {
            ...actionsEnv,
            GITHUB_ACTIONS: 'true',
        };

        assert.deepEquals(
            [
                detectCiContext({
                    env: {},
                }),
                detectCiContext({
                    env: {
                        ...markedEnv,
                        GITHUB_RUN_ID: undefined,
                    },
                }),
                detectCiContext({
                    env: {
                        ...markedEnv,
                        GITHUB_SERVER_URL: 'not a url',
                    },
                }),
                detectCiContext({
                    env: {
                        ...markedEnv,
                        GITHUB_SERVER_URL: undefined,
                    },
                }),
                detectCiContext({
                    env: {
                        ...markedEnv,
                        GITHUB_REPOSITORY: 'no-slash',
                    },
                }),
                detectCiContext({
                    env: {
                        ...markedEnv,
                        GITHUB_REPOSITORY: 'owner/',
                    },
                }),
                detectCiContext({
                    env: {
                        ...gitlabEnv,
                        CI_PIPELINE_ID: undefined,
                    },
                }),
                detectCiContext({
                    env: {
                        ...markedEnv,
                        GITHUB_REPOSITORY: undefined,
                    },
                }),
                detectCiContext({
                    env: {
                        ...gitlabEnv,
                        CI_PROJECT_PATH: undefined,
                    },
                }),
                detectCiContext({
                    env: {
                        ...gitlabEnv,
                        CI_SERVER_URL: undefined,
                    },
                }),
            ],
            [
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
            ],
        );
    });
    it('leaves the workflow and workspace empty when the runner does not set them', () => {
        assert.deepEquals(
            [
                detectCiContext({
                    env: {
                        ...actionsEnv,
                        GITHUB_ACTIONS: 'true',
                        GITHUB_WORKFLOW_REF: undefined,
                        GITHUB_WORKSPACE: undefined,
                    },
                }),
                detectCiContext({
                    env: {
                        ...gitlabEnv,
                        CI_PROJECT_DIR: undefined,
                    },
                }),
            ],
            [
                {
                    ...baseExpected,
                    forgeType: ForgeType.Github,
                    workflow: '',
                    workspaceDir: '',
                },
                {
                    ...gitlabExpected,
                    workspaceDir: '',
                },
            ],
        );
    });
    it('reads GitLab CI with subgroups and never exposes the job token', () => {
        assert.deepEquals(
            detectCiContext({
                env: {
                    ...gitlabEnv,
                    CI_JOB_TOKEN: 'fake-job-token',
                    CI_PIPELINE_NAME: 'my pipeline',
                    GITHUB_ACTIONS: 'true',
                },
            }),
            {
                ...gitlabExpected,
                workflow: 'my pipeline',
                token: undefined,
            },
        );
    });
    it('reads GitLab merge request and tag pipelines', () => {
        assert.deepEquals(
            [
                detectCiContext({
                    env: {
                        ...gitlabEnv,
                        CI_MERGE_REQUEST_IID: '8',
                        CI_MERGE_REQUEST_REF_PATH: 'refs/merge-requests/8/head',
                    },
                }),
                detectCiContext({
                    env: {
                        ...gitlabEnv,
                        CI_MERGE_REQUEST_IID: '8',
                    },
                })?.ref,
                detectCiContext({
                    env: {
                        ...gitlabEnv,
                        CI_COMMIT_TAG: 'v1.0.0',
                        CI_MERGE_REQUEST_IID: 'nope',
                    },
                }),
            ],
            [
                {
                    ...gitlabExpected,
                    ref: 'refs/merge-requests/8/head',
                    pullRequestNumber: 8,
                },
                'refs/merge-requests/8/head',
                {
                    ...gitlabExpected,
                    ref: 'refs/tags/v1.0.0',
                },
            ],
        );
    });
    it('defaults to the process environment, and has none without a process', () => {
        assert.deepEquals(
            detectCiContext(),
            detectCiContext({
                env: process.env,
            }),
        );

        const originalProcess = globalThis.process;
        Object.defineProperty(globalThis, 'process', {
            value: undefined,
            configurable: true,
        });
        try {
            assert.isUndefined(detectCiContext());
        } finally {
            Object.defineProperty(globalThis, 'process', {
                value: originalProcess,
                configurable: true,
            });
        }
    });
});
