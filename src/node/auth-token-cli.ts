import {ForgeAuthError} from '../errors/forge-auth.error.js';
import {runCommand as defaultRunCommand} from './run-command.js';

/**
 * Every forge CLI that prints its token with `<cli> auth token`.
 *
 * @category Internal
 */
export enum AuthTokenCli {
    /** The GitHub CLI. */
    Gh = 'gh',
    /** The Gitea CLI. */
    Gt = 'gt',
}

const cliSettings: Readonly<Record<AuthTokenCli, Readonly<{hostFlag: string; label: string}>>> = {
    [AuthTokenCli.Gh]: {
        hostFlag: '--hostname',
        label: 'GitHub',
    },
    [AuthTokenCli.Gt]: {
        hostFlag: '--host',
        label: 'Gitea',
    },
};

/**
 * Reads a forge CLI's token via `<cli> auth token`.
 *
 * @category Internal
 * @throws {@link ForgeAuthError} When `cli` isn't installed or isn't logged into `host`.
 */
export async function readAuthTokenCliToken({
    cli,
    host,
    loginHint,
    runCommand = defaultRunCommand,
}: Readonly<{
    cli: AuthTokenCli;
    host: string | undefined;
    loginHint: string;
    runCommand?: typeof defaultRunCommand | undefined;
}>) {
    const output = await runCommand({
        command: cli,
        args: [
            'auth',
            'token',
            ...(host
                ? [
                      cliSettings[cli].hostFlag,
                      host,
                  ]
                : []),
        ],
    });
    const token = output.stdout.trim();

    if (output.exitCode !== 0 || !token) {
        throw new ForgeAuthError({
            message: `Failed to read a token from the ${cliSettings[cli].label} CLI: ${output.stderr.trim() || 'no token printed.'}`,
            loginHint,
        });
    }

    return token;
}
