import {extractErrorMessage, getEnumValues, type PartialWithUndefined} from '@augment-vir/common';
import {isValidFullDate, toUtcIsoString} from 'date-vir';
import {AuthType, type AnyForgeAuth} from '../auth/auth.js';
import {defaultForgeHosts, ForgeType} from '../data/forge-type.js';
import {splitRepoPath} from '../data/repo-ref.js';
import {createForge} from '../forge/create-forge.js';
import {
    ForgeScope,
    gitForgeMemberScopes,
    type GitForge,
    type HostGitForge,
} from '../forge/git-forge.js';
import {parseServerUrl} from '../forge/server-url.js';
import {detectRepo} from '../repo/detect-repo.js';
import {inferForgeType} from '../repo/infer-forge-type.js';
import {callForgeMethod, ForgeMethodName} from './forge-methods.js';

/**
 * Commands available in the `forge-adapter` CLI.
 *
 * @category Internal
 */
export enum ForgeAdapterCommand {
    /** Print the forge repo detected from the current directory's git remote. */
    Repo = 'repo',
    /**
     * Check auth and print the current user. Fails with the login hint when auth doesn't work.
     * Needs no repo when `--host`, `--server-url`, or `--forge` says which forge to use.
     */
    Auth = 'auth',
    /** Run one `GitForge` method, such as `call getPullRequest '{"number": 5}'`. */
    Call = 'call',
}

/**
 * The `bin` name of the `forge-adapter` CLI.
 *
 * @category Internal
 */
export const forgeAdapterBinName = 'forge-adapter';

/**
 * Params for {@link runCli}.
 *
 * @category Internal
 */
export type RunCliParams = {
    /**
     * Only the args after the command name, such as `['repo', '--remote', 'upstream']`. Use
     * `extractRelevantArgs` from `cli-vir` to strip `node` and the script path from
     * `process.argv`.
     */
    args: ReadonlyArray<string>;
} & PartialWithUndefined<{
    /** @default process.cwd() */
    cwd: string;
    /**
     * Sends every HTTP request the forge makes, such as to mock responses.
     *
     * @default globalThis.fetch
     */
    fetch: typeof globalThis.fetch;
}>;

const envAuthPrefix = 'env:';

function parseAuthFlag(value: string | undefined) {
    if (!value || value === AuthType.Cli) {
        return {
            type: AuthType.Cli,
        } satisfies AnyForgeAuth;
    }

    const variableNames = value.startsWith(envAuthPrefix)
        ? value.slice(envAuthPrefix.length).split(',').filter(Boolean)
        : [];

    if (!variableNames.length) {
        throw new Error(
            `Invalid --auth '${value}'. Use '${AuthType.Cli}' or '${envAuthPrefix}VARIABLE_NAME'.`,
        );
    }

    return {
        type: AuthType.Env,
        variableNames,
    } satisfies AnyForgeAuth;
}

type RepoFlags = Readonly<{
    cwd: string | undefined;
    remote: string | undefined;
    forge: ForgeType | undefined;
    host: string | undefined;
    serverUrl: string | undefined;
    repo: string | undefined;
}>;

async function resolveRepoRef({cwd, remote, forge, host, serverUrl, repo}: RepoFlags) {
    if (repo) {
        const repoRef = splitRepoPath({
            path: repo,
            host:
                host ||
                (serverUrl ? parseServerUrl(serverUrl).host : '') ||
                defaultForgeHosts[forge || ForgeType.Github],
        });
        if (!repoRef) {
            throw new Error(`Invalid --repo '${repo}'. Use 'owner/name'.`);
        }

        return {
            ...repoRef,
            serverUrl,
        };
    }

    const detected = await detectRepo({
        cwd,
        remoteName: remote,
        serverUrl,
    });

    return {
        ...detected,
        host: host || detected.host,
        /** A detected plain HTTP server URL is on the detected host, which `--host` replaces. */
        serverUrl: host ? serverUrl : detected.serverUrl,
    };
}

/** The forge type is inferred from the final host, since `--host` can replace the detected one. */
async function resolveRepo(flags: RepoFlags) {
    const repoRef = await resolveRepoRef(flags);

    return {
        ...repoRef,
        forgeType:
            flags.forge ||
            inferForgeType({
                host: repoRef.host,
            }),
    };
}

async function createCliForge({
    auth,
    fetch,
    scope,
    ...repoFlags
}: RepoFlags &
    Readonly<{
        auth: string | undefined;
        fetch: typeof globalThis.fetch | undefined;
        scope: ForgeScope;
    }>) {
    /** A host-scoped member needs no repo, so it works outside a git checkout when told the host. */
    if (
        scope === ForgeScope.Host &&
        !repoFlags.repo &&
        (repoFlags.host || repoFlags.serverUrl || repoFlags.forge)
    ) {
        const host =
            repoFlags.host || (repoFlags.serverUrl ? parseServerUrl(repoFlags.serverUrl).host : '');
        const hostForgeType =
            repoFlags.forge ||
            inferForgeType({
                host,
            });

        if (!hostForgeType) {
            throw new Error(`Unrecognized forge host '${host}'. Pass --forge.`);
        }

        return createForge({
            forgeType: hostForgeType,
            host: host || undefined,
            serverUrl: repoFlags.serverUrl,
            auth: parseAuthFlag(auth),
            fetch,
        });
    }

    const {forgeType, serverUrl, ...repo} = await resolveRepo(repoFlags);

    if (!forgeType) {
        throw new Error(`Unrecognized forge host '${repo.host}'. Pass --forge.`);
    }

    return createForge({
        forgeType,
        repo,
        serverUrl,
        auth: parseAuthFlag(auth),
        fetch,
    });
}

/**
 * Runs the `forge-adapter` CLI. Safe to import in the browser, but calling it dynamically imports
 * Node.js modules so it rejects there.
 *
 * @category Util
 * @returns The command's result, which the bin script prints as JSON.
 */
export async function runCli({args, cwd, fetch}: Readonly<RunCliParams>) {
    /* c8 ignore next: tsx wraps every `import()` in an interop `.then()` whose branches never run. */
    const {parseStrippedArgs, FlagRequirement} = await import('cli-vir');

    const parsedArgs = parseStrippedArgs(
        args,
        {
            command: {
                description: 'The command to run.',
                position: 0,
                type: ForgeAdapterCommand,
                required: true,
            },
            methodName: {
                description: "For 'call': the GitForge method to run.",
                position: 1,
                type: ForgeMethodName,
            },
            params: {
                description: "For 'call': the method's params as a JSON object.",
                position: 2,
            },
            remote: {
                description: "The git remote to detect the repo from. Defaults to 'origin'.",
                flag: {
                    valueRequirement: FlagRequirement.Required,
                },
            },
            forge: {
                description: 'The forge type. Defaults to the one inferred from the host.',
                flag: {
                    valueRequirement: FlagRequirement.Required,
                },
                type: ForgeType,
            },
            host: {
                description: "The forge's host, such as a self-hosted server.",
                flag: {
                    valueRequirement: FlagRequirement.Required,
                },
            },
            serverUrl: {
                description:
                    "The forge's root URL, for a server on plain HTTP or under a sub-path, such as 'http://localhost:3000/git'.",
                flag: {
                    valueRequirement: FlagRequirement.Required,
                },
            },
            repo: {
                description: "The repo as 'owner/name', instead of detecting it from git.",
                flag: {
                    valueRequirement: FlagRequirement.Required,
                },
            },
            auth: {
                description: "'cli' (the default) or 'env:VARIABLE_NAME'.",
                flag: {
                    valueRequirement: FlagRequirement.Required,
                },
            },
        },
        {
            binName: forgeAdapterBinName,
        },
    );

    const repoFlags: RepoFlags = {
        cwd,
        remote: parsedArgs.remote || undefined,
        forge: parsedArgs.forge || undefined,
        host: parsedArgs.host || undefined,
        serverUrl: parsedArgs.serverUrl || undefined,
        repo: parsedArgs.repo || undefined,
    };
    const forgeFlags = {
        ...repoFlags,
        auth: parsedArgs.auth || undefined,
        fetch,
    };

    const commandHandlers = {
        async [ForgeAdapterCommand.Repo]() {
            return await resolveRepo(repoFlags);
        },
        async [ForgeAdapterCommand.Auth]() {
            const forge = await createCliForge({
                ...forgeFlags,
                scope: ForgeScope.Host,
            });
            return {
                forgeType: forge.forgeType,
                host: forge.host,
                user: await forge.getCurrentUser(),
            };
        },
        async [ForgeAdapterCommand.Call]() {
            if (!parsedArgs.methodName) {
                throw new Error(
                    `'call' needs a method name: ${getEnumValues(ForgeMethodName).join(', ')}.`,
                );
            }
            return await callForgeMethod({
                forge: (await createCliForge({
                    ...forgeFlags,
                    scope: gitForgeMemberScopes[parsedArgs.methodName],
                })) satisfies GitForge | HostGitForge as GitForge,
                methodName: parsedArgs.methodName,
                rawParams: parseJsonParams(parsedArgs.params || ''),
            });
        },
    } satisfies Record<ForgeAdapterCommand, () => Promise<unknown>>;

    return await commandHandlers[parsedArgs.command]();
}

function parseJsonParams(rawParams: string) {
    if (!rawParams) {
        return {};
    }
    try {
        const parsed: unknown = JSON.parse(rawParams);
        return parsed;
    } catch (error) {
        throw new Error(`Params must be a JSON object: ${extractErrorMessage(error)}`, {
            cause: error,
        });
    }
}

/**
 * Same as `JSON.stringify` with 4-space indentation and a trailing newline, but writes each
 * `FullDate` as a UTC ISO string instead of its object form, and writes `undefined` as `null` so
 * the output is always JSON.
 *
 * @category Internal
 */
export function formatCliResult(result: unknown) {
    return `${JSON.stringify(
        result ?? null,
        (key, value: unknown) => (isValidFullDate(value) ? toUtcIsoString(value) : value),
        4,
    )}\n`;
}
