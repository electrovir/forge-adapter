import {getObjectTypedKeys, type PartialWithUndefined} from '@augment-vir/common';
import {defineShape, enumShape, optionalShape} from 'object-shape-tester';
import {extractWorkflowFileName} from '../data/ci.js';
import {ForgeType} from '../data/forge-type.js';
import {positiveIntegerShape} from '../data/integer-shapes.js';
import {repoRefShape, splitRepoPath} from '../data/repo-ref.js';
import {parseServerUrl} from '../forge/server-url.js';

/**
 * Shape definition for {@link CiContext}.
 *
 * @category Internal
 */
export const ciContextShape = defineShape({
    forgeType: enumShape(ForgeType),
    /** Includes the port when the server URL has a non-default one. */
    host: '',
    /**
     * The server's root URL, such as `https://example.com/git`. Pass it as `serverUrl` when
     * creating the forge, so that servers on plain HTTP or under a sub-path work.
     */
    serverUrl: '',
    repo: repoRefShape,
    /**
     * The fully formed ref that triggered the run, such as `refs/heads/main`, `refs/tags/v1.0.0`,
     * or `refs/pull/5/merge`.
     */
    ref: '',
    sha: '',
    /**
     * `undefined` outside pull request runs. GitHub, Gitea, and Forgejo only expose it through the
     * ref, so events whose ref is the base branch (such as `pull_request_target`) leave it
     * `undefined`. The event payload file isn't read, to keep this browser-safe.
     */
    pullRequestNumber: optionalShape(positiveIntegerShape(), {
        alsoUndefined: true,
    }),
    /** Matches `CiRun.id` from `listCiRuns` on the same forge. */
    runId: '',
    /**
     * Matches `CiRun.workflow` from `listCiRuns` on the same forge: the workflow's file name on
     * GitHub, Gitea, and Forgejo, and the pipeline's name on GitLab. Empty when the CI system
     * doesn't set one, such as an unnamed GitLab pipeline.
     */
    workflow: '',
    /** Where the checkout is on the runner. */
    workspaceDir: '',
    /**
     * A token that the CI system exposes to the job as an environment variable, or `undefined` when
     * it doesn't.
     */
    token: optionalShape('', {
        alsoUndefined: true,
    }),
});

/**
 * The forge, repo, and run that a CI job is executing for. See {@link detectCiContext}.
 *
 * @category Internal
 */
export type CiContext = typeof ciContextShape.runtimeType;

/**
 * Environment variables, as in `process.env`.
 *
 * @category Internal
 */
export type CiEnv = Readonly<Record<string, string | undefined>>;

/** `process` doesn't exist in a browser, though the Node.js types say it always does. */
const globalWithProcess: Partial<{process: {env: CiEnv}}> = globalThis;

/** Variables that mark a Gitea, Forgejo, or GitHub Actions runner. */
const actionsMarkers = {
    [ForgeType.Forgejo]: 'FORGEJO_ACTIONS',
    [ForgeType.Gitea]: 'GITEA_ACTIONS',
    [ForgeType.Github]: 'GITHUB_ACTIONS',
} as const satisfies Partial<Record<ForgeType, string>>;

/**
 * Variables that can hold the job's token, in priority order. Only Forgejo's runner sets one by
 * itself; on GitHub and Gitea the workflow has to map the secret into the environment. A forge
 * never reads `GITHUB_TOKEN` except GitHub itself, so a GitHub token is never sent to another
 * server.
 */
const actionsTokenVariables: Readonly<Record<keyof typeof actionsMarkers, ReadonlyArray<string>>> =
    {
        [ForgeType.Forgejo]: [
            'FORGEJO_TOKEN',
        ],
        [ForgeType.Gitea]: [
            'GITEA_TOKEN',
        ],
        [ForgeType.Github]: [
            'GITHUB_TOKEN',
        ],
    };

function parseHost(url: string) {
    try {
        return parseServerUrl(url).host;
    } catch {
        return undefined;
    }
}

function readActionsContext({
    env,
    forgeType,
}: Readonly<{env: CiEnv; forgeType: keyof typeof actionsMarkers}>): CiContext | undefined {
    const serverUrl = env.GITHUB_SERVER_URL || '';
    const host = parseHost(serverUrl);
    const repo = splitRepoPath({
        path: env.GITHUB_REPOSITORY || '',
        host: host || '',
    });
    const ref = env.GITHUB_REF;
    const sha = env.GITHUB_SHA;
    const runId = env.GITHUB_RUN_ID;

    if (!host || !repo || !ref || !sha || !runId) {
        return undefined;
    }

    const pullRequestMatch = ref.match(/^refs\/pull\/(\d+)\//);
    const tokenVariable = actionsTokenVariables[forgeType].find((name) => env[name]);

    return {
        forgeType,
        host,
        serverUrl,
        repo,
        ref,
        sha,
        pullRequestNumber: pullRequestMatch?.[1] ? Number(pullRequestMatch[1]) : undefined,
        runId,
        workflow: extractWorkflowFileName(
            env.GITHUB_WORKFLOW_REF ||
                (forgeType === ForgeType.Github ? '' : env.GITHUB_WORKFLOW || ''),
        ),
        workspaceDir: env.GITHUB_WORKSPACE || '',
        token: tokenVariable ? env[tokenVariable] : undefined,
    };
}

function readGitlabContext(env: CiEnv): CiContext | undefined {
    const serverUrl = env.CI_SERVER_URL || '';
    const host = parseHost(serverUrl);
    const repo = splitRepoPath({
        path: env.CI_PROJECT_PATH || '',
        host: host || '',
    });
    const sha = env.CI_COMMIT_SHA;
    const runId = env.CI_PIPELINE_ID;
    const branchOrTag = env.CI_COMMIT_REF_NAME;

    if (!host || !repo || !sha || !runId || !branchOrTag) {
        return undefined;
    }

    const mergeRequestNumber = Number(env.CI_MERGE_REQUEST_IID);
    const isMergeRequest = Number.isSafeInteger(mergeRequestNumber) && mergeRequestNumber > 0;

    return {
        forgeType: ForgeType.Gitlab,
        host,
        serverUrl,
        repo,
        ref: env.CI_COMMIT_TAG
            ? `refs/tags/${env.CI_COMMIT_TAG}`
            : isMergeRequest
              ? env.CI_MERGE_REQUEST_REF_PATH || `refs/merge-requests/${mergeRequestNumber}/head`
              : `refs/heads/${branchOrTag}`,
        sha,
        pullRequestNumber: isMergeRequest ? mergeRequestNumber : undefined,
        runId,
        workflow: env.CI_PIPELINE_NAME || '',
        workspaceDir: env.CI_PROJECT_DIR || '',
        token: undefined,
    };
}

/**
 * Reads which forge, repo, and run a CI job is executing for, from the environment variables that
 * the CI system sets. Understands GitHub Actions, Gitea Actions, Forgejo Actions, and GitLab CI.
 * Pure and safe to import in the browser: it only reads `env`.
 *
 * Gitea and Forgejo runners also set the `GITHUB_*` variables, so their own marker variable
 * (`GITEA_ACTIONS` or `FORGEJO_ACTIONS`) is checked before `GITHUB_ACTIONS`.
 *
 * `token` is only set when the job's environment has one. GitHub and Gitea runners don't put their
 * automatic token in the environment, so map it in your workflow (`env: GITHUB_TOKEN: ${{
 * secrets.GITHUB_TOKEN }}`). On GitLab, `token` is always `undefined`: `CI_JOB_TOKEN` only
 * authenticates a limited set of API endpoints, so pass a personal or project access token from a
 * CI/CD variable of your own instead.
 *
 * @category Util
 * @returns `undefined` when `env` isn't a recognized CI job, or lacks the variables that identify
 *   the repo and run.
 */
export function detectCiContext({
    env = globalWithProcess.process?.env,
}: Readonly<PartialWithUndefined<{env: CiEnv}>> = {}): CiContext | undefined {
    if (!env) {
        return undefined;
    } else if (env.GITLAB_CI === 'true') {
        return readGitlabContext(env);
    }

    const forgeType = getObjectTypedKeys(actionsMarkers).find(
        (candidate) => env[actionsMarkers[candidate]] === 'true',
    );

    return forgeType
        ? readActionsContext({
              env,
              forgeType,
          })
        : undefined;
}
