import {type PartialWithUndefined} from '@augment-vir/common';
import {type ForgeType} from '../data/forge-type.js';
import {parseServerUrl} from '../forge/server-url.js';
import {inferForgeType} from './infer-forge-type.js';
import {parseRemoteUrl} from './parse-remote-url.js';

/**
 * Params for {@link detectRepo}.
 *
 * @category Internal
 */
export type DetectRepoParams = PartialWithUndefined<{
    /** @default process.cwd() */
    cwd: string;
    /** @default 'origin' */
    remoteName: string;
    /** Passed to {@link inferForgeType}. */
    knownHosts: Readonly<Record<string, ForgeType>>;
    /**
     * The server's root URL, as `GitForgeParams.serverUrl` takes it. A sub-path in it, such as
     * `git` in `https://example.com/git`, is removed from the front of the remote's owner, since
     * the remote URL alone can't tell a sub-path from a GitLab group.
     */
    serverUrl: string;
}>;

/**
 * Finds the forge repo for a local git checkout from its remote URL. Node.js only: this dynamically
 * imports `node:child_process` to run `git`.
 *
 * @category Util
 * @returns `forgeType` is `undefined` when the host isn't recognized. `remoteUrl` has the
 *   credentials (`user:token@`) of an HTTP(S) remote removed. `serverUrl` is the given one, or
 *   `http://<host>` for a plain HTTP remote, or else `undefined`.
 * @throws `Error` When the remote can't be read or its URL isn't a recognizable repo URL.
 */
export async function detectRepo({
    cwd,
    remoteName = 'origin',
    knownHosts,
    serverUrl,
}: DetectRepoParams = {}) {
    /* c8 ignore next: tsx wraps every `import()` in an interop `.then()` whose branches never run. */
    const {readGitRemoteUrl} = await import('../node/read-git-remote-url.js');
    /** An HTTPS remote can hold a token as `user:token@`, which must not leak into output or errors. */
    const remoteUrl = (
        await readGitRemoteUrl({
            cwd,
            remoteName,
        })
    ).replace(/^(https?:\/\/)[^@/]*@/i, '$1');
    const repo = parseRemoteUrl(remoteUrl);

    if (!repo) {
        throw new Error(`Git remote '${remoteName}' has an unrecognized URL: ${remoteUrl}`);
    }

    const basePath = serverUrl ? parseServerUrl(serverUrl).basePaths.join('/') : '';

    return {
        ...repo,
        owner:
            basePath && repo.owner.startsWith(`${basePath}/`)
                ? repo.owner.slice(basePath.length + 1)
                : repo.owner,
        remoteUrl,
        serverUrl: serverUrl || (/^http:\/\//i.test(remoteUrl) ? `http://${repo.host}` : undefined),
        forgeType: inferForgeType({
            host: repo.host,
            knownHosts,
        }),
    };
}
