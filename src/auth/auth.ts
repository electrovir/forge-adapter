// cspell:words glab

import {type MaybePromise, type PartialWithUndefined} from '@augment-vir/common';
import {calculateRelativeDate, getNowInUtcTimezone, isDateAfter, type FullDate} from 'date-vir';
import {defaultForgeHosts, ForgeType} from '../data/forge-type.js';
import {ForgeAuthError} from '../errors/forge-auth.error.js';

/**
 * Every way this package can obtain a forge token.
 *
 * @category Internal
 */
export enum AuthType {
    /** A token passed in directly. Works in the browser. */
    Token = 'token',
    /** A token read from an environment variable. Node.js only. */
    Env = 'env',
    /** A token read from the forge's own CLI login, such as `gh` for GitHub. Node.js only. */
    Cli = 'cli',
}

/**
 * Auth with a token passed in directly. The only {@link AnyForgeAuth} that works in the browser.
 *
 * @category Internal
 */
export type TokenForgeAuth = {
    type: AuthType.Token;
    token: string;
};

/**
 * Auth with a token read from an environment variable. Node.js only.
 *
 * @category Internal
 */
export type EnvForgeAuth = {
    type: AuthType.Env;
    /** Checked in order. The first one that is set and non-empty is used. */
    variableNames: ReadonlyArray<string>;
};

/**
 * Auth with the token from the forge's own CLI login: `gh auth token` for GitHub, `gt auth token`
 * for Gitea, the login `fj auth login` saves for Forgejo, and `glab auth credential-helper` (glab
 * 1.85.0 or newer) for GitLab. Node.js only.
 *
 * @category Internal
 */
export type CliForgeAuth = {
    type: AuthType.Cli;
} & PartialWithUndefined<{
    /**
     * Which host's login to use, including any port, such as a detected repo's `host`. A forge
     * fills this in with its repo's host. Used on its own, each forge's CLI falls back to its own
     * default host when this is omitted.
     */
    host: string;
}>;

/**
 * How to authenticate with a forge. Only {@link TokenForgeAuth} works in the browser.
 *
 * @category Internal
 */
export type AnyForgeAuth = TokenForgeAuth | EnvForgeAuth | CliForgeAuth;

/**
 * What every auth type resolves to.
 *
 * @category Internal
 */
export type ForgeCredential = {
    token: string;
} & PartialWithUndefined<{
    /** When `token` stops working. `undefined` when it doesn't expire or the expiry is unknown. */
    expiresAt: FullDate;
}>;

/**
 * Params for the credential functions in this module, such as {@link getLoginHint} and
 * {@link resolveCredential}.
 *
 * @category Internal
 */
export type AuthParams<Auth extends AnyForgeAuth = AnyForgeAuth> = {
    auth: Readonly<Auth>;
    forgeType: ForgeType;
} & PartialWithUndefined<{
    /**
     * The forge's server origin, such as `http://localhost:3000`. Only `fj` and `gt` use it, for a
     * server on plain HTTP, since both assume HTTPS for a bare host.
     */
    serverOrigin: string;
}>;

type AuthHandlers<Output> = {
    [Type in AuthType]: (
        params: Readonly<AuthParams<Extract<AnyForgeAuth, {type: Type}>>>,
    ) => Output;
};

/** How {@link AuthType.Cli} logs in with one forge's CLI. */
type ForgeCliLogin = {
    createLoginHint(params: Readonly<CliLoginHost>): string;
    readToken(params: Readonly<CliLoginHost & {loginHint: string}>): Promise<ForgeCredential>;
};

type CliLoginHost = {
    host: string | undefined;
    serverOrigin: string | undefined;
};

/** What `fj --host` needs: the bare host, or the origin for a server on plain HTTP. */
function getFjCliHost({
    host = defaultForgeHosts[ForgeType.Forgejo],
    serverOrigin,
}: Readonly<CliLoginHost>) {
    return serverOrigin?.startsWith('http://') ? serverOrigin : host;
}

/** Reads the token for the CLI that is `AuthTokenCli[cliName]`, which Node.js alone can import. */
async function readAuthTokenCliCredential({
    cliName,
    ...params
}: Readonly<{host: string | undefined; loginHint: string; cliName: 'Gh' | 'Gt'}>) {
    /* c8 ignore next: tsx wraps every `import()` in an interop `.then()` whose branches never run. */
    const {AuthTokenCli, readAuthTokenCliToken} = await import('../node/auth-token-cli.js');
    return {
        token: await readAuthTokenCliToken({
            ...params,
            cli: AuthTokenCli[cliName],
        }),
    };
}

const cliByForge: Readonly<Record<ForgeType, ForgeCliLogin>> = {
    [ForgeType.Github]: {
        createLoginHint({host}) {
            return host ? `Run \`gh auth login --hostname ${host}\`.` : 'Run `gh auth login`.';
        },
        async readToken(params) {
            return await readAuthTokenCliCredential({
                ...params,
                cliName: 'Gh',
            });
        },
    },
    [ForgeType.Gitea]: {
        createLoginHint({host, serverOrigin}) {
            const cliHost = serverOrigin || (host && `https://${host}`);
            return cliHost ? `Run \`gt auth login --host ${cliHost}\`.` : 'Run `gt auth login`.';
        },
        async readToken({host, serverOrigin, loginHint}) {
            return await readAuthTokenCliCredential({
                /** `gt` reads a bare host as HTTPS, so a server on plain HTTP needs its origin. */
                host: serverOrigin || host,
                loginHint,
                cliName: 'Gt',
            });
        },
    },
    [ForgeType.Forgejo]: {
        createLoginHint(params) {
            /** Without `--host`, `fj` uses the current directory's git remote host. */
            return `Run \`fj --host ${getFjCliHost(params)} auth login\`.`;
        },
        async readToken({loginHint, ...params}) {
            /* c8 ignore next: tsx wraps every `import()` in an interop `.then()` whose branches never run. */
            const {readFjCliToken} = await import('../node/fj-cli-token.js');
            return {
                token: await readFjCliToken({
                    host: params.host,
                    cliHost: getFjCliHost(params),
                    loginHint,
                }),
            };
        },
    },
    [ForgeType.Gitlab]: {
        createLoginHint({host}) {
            return host ? `Run \`glab auth login --hostname ${host}\`.` : 'Run `glab auth login`.';
        },
        async readToken(params) {
            /* c8 ignore next: tsx wraps every `import()` in an interop `.then()` whose branches never run. */
            const {readGlabCliToken} = await import('../node/glab-cli-token.js');
            return await readGlabCliToken(params);
        },
    },
};

const loginHints: AuthHandlers<string> = {
    [AuthType.Token]() {
        return 'Check that the provided token is valid and has the required scopes.';
    },
    [AuthType.Env]({auth}) {
        return `Set ${auth.variableNames.join(' or ')} to a valid token.`;
    },
    [AuthType.Cli]({auth, forgeType, serverOrigin}) {
        return cliByForge[forgeType].createLoginHint({
            host: auth.host,
            serverOrigin,
        });
    },
};

const credentialResolvers: AuthHandlers<MaybePromise<ForgeCredential>> = {
    [AuthType.Token](params) {
        if (!params.auth.token) {
            throw new ForgeAuthError({
                message: 'The provided token is empty.',
                loginHint: loginHints[AuthType.Token](params),
            });
        }
        return {
            token: params.auth.token,
        };
    },
    async [AuthType.Env](params) {
        /* c8 ignore next: tsx wraps every `import()` in an interop `.then()` whose branches never run. */
        const {readEnvToken} = await import('../node/env-token.js');
        const token = readEnvToken({
            variableNames: params.auth.variableNames,
        });
        if (!token) {
            throw new ForgeAuthError({
                message: 'No token environment variable is set.',
                loginHint: loginHints[AuthType.Env](params),
            });
        }
        return {
            token,
        };
    },
    async [AuthType.Cli](params) {
        return await cliByForge[params.forgeType].readToken({
            host: params.auth.host,
            serverOrigin: params.serverOrigin,
            loginHint: loginHints[AuthType.Cli](params),
        });
    },
};

/**
 * What the user should do to fix the given auth when it fails.
 *
 * @category Internal
 */
export function getLoginHint(params: Readonly<AuthParams>) {
    return (
        loginHints[params.auth.type] satisfies AuthHandlers<string>[AuthType] as (
            params: Readonly<AuthParams>,
        ) => string
    )(params);
}

/**
 * Obtains the token for the given auth. {@link AuthType.Env} and {@link AuthType.Cli} dynamically
 * import Node.js modules, so they reject in the browser.
 *
 * @category Internal
 * @throws {@link ForgeAuthError} When no token can be obtained.
 */
export async function resolveCredential(params: Readonly<AuthParams>) {
    return await (
        credentialResolvers[params.auth.type] satisfies AuthHandlers<
            MaybePromise<ForgeCredential>
        >[AuthType] as (params: Readonly<AuthParams>) => MaybePromise<ForgeCredential>
    )(params);
}

/**
 * Wraps {@link resolveCredential} so the token is only obtained once, on first use. A failed attempt
 * isn't cached, so the next call tries again. A credential that has reached or is about to reach
 * its `expiresAt` is obtained again.
 *
 * @category Internal
 */
export function createCachedCredential(params: Readonly<AuthParams>) {
    const cache: {promise: Promise<ForgeCredential> | undefined} = {
        promise: undefined,
    };

    async function readCachedCredential() {
        cache.promise ||= resolveCredential(params).catch((error: unknown) => {
            cache.promise = undefined;
            throw error;
        });
        return {
            promise: cache.promise,
            credential: await cache.promise,
        };
    }

    return async () => {
        const {promise, credential} = await readCachedCredential();

        if (
            !credential.expiresAt ||
            isDateAfter({
                fullDate: credential.expiresAt,
                relativeTo: calculateRelativeDate(getNowInUtcTimezone(), {
                    minutes: 1,
                }),
            })
        ) {
            return credential;
        }

        /** Another call may have already replaced the expired credential. */
        if (cache.promise === promise) {
            cache.promise = undefined;
        }
        return (await readCachedCredential()).credential;
    };
}
