import {extractErrorMessage, type PartialWithUndefined} from '@augment-vir/common';
import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {assertWrapValidShape, defineShape, recordShape} from 'object-shape-tester';
import {defaultForgeHosts, ForgeType} from '../data/forge-type.js';
import {ForgeAuthError} from '../errors/forge-auth.error.js';
import {runCommand as defaultRunCommand} from './run-command.js';

const fjKeysShape = defineShape({
    hosts: recordShape({
        keys: '',
        values: {
            token: '',
        },
    }),
});

/**
 * Where the Forgejo CLI saves its logins. `fj` builds this with the Rust `directories` crate's
 * `ProjectDirs::from("", "forgejo-cli", "forgejo-cli").data_dir()`.
 *
 * @category Internal
 */
export function getFjKeysPath({
    platform = process.platform,
    homeDir = homedir(),
    environment = process.env,
}: PartialWithUndefined<{
    platform: NodeJS.Platform;
    homeDir: string;
    environment: Readonly<Record<string, string | undefined>>;
}> = {}) {
    if (platform === 'darwin') {
        return join(
            homeDir,
            'Library',
            'Application Support',
            'forgejo-cli.forgejo-cli',
            'keys.json',
        );
    } else if (platform === 'win32') {
        return join(
            environment.APPDATA || join(homeDir, 'AppData', 'Roaming'),
            'forgejo-cli',
            'forgejo-cli',
            'data',
            'keys.json',
        );
    } else {
        return join(
            environment.XDG_DATA_HOME || join(homeDir, '.local', 'share'),
            'forgejo-cli',
            'keys.json',
        );
    }
}

async function readFjKeysToken({
    keysPath,
    host,
    loginHint,
}: Readonly<{
    keysPath: string;
    host: string;
    loginHint: string;
}>) {
    try {
        return assertWrapValidShape(JSON.parse(await readFile(keysPath, 'utf8')), fjKeysShape)
            .hosts[host]?.token;
    } catch (error) {
        throw new ForgeAuthError({
            message: `Failed to read the Forgejo CLI's logins from ${keysPath}: ${extractErrorMessage(error)}`,
            loginHint,
        });
    }
}

/**
 * Reads the Forgejo CLI's token for `host` from the logins `fj auth login` saves. `fj` has no
 * command that prints a token, and its OAuth tokens expire, so this first runs `fj whoami`, which
 * refreshes an expired token and saves it.
 *
 * @category Internal
 * @throws {@link ForgeAuthError} When `fj` isn't installed or isn't logged into `host`.
 */
export async function readFjCliToken({
    host = defaultForgeHosts[ForgeType.Forgejo],
    cliHost = host,
    loginHint,
    runCommand = defaultRunCommand,
    keysPath = getFjKeysPath(),
}: Readonly<
    {
        loginHint: string;
    } & PartialWithUndefined<{
        host: string;
        /**
         * What `fj --host` gets, when it differs from `host`. `fj` assumes HTTPS for a bare host,
         * so a server on plain HTTP needs its origin, such as `http://localhost:3000`. `fj` still
         * saves that login under the bare host.
         */
        cliHost: string;
        runCommand: typeof defaultRunCommand;
        keysPath: string;
    }>
>) {
    const output = await runCommand({
        command: 'fj',
        args: [
            '--host',
            cliHost,
            'whoami',
        ],
    });

    if (output.exitCode !== 0) {
        throw new ForgeAuthError({
            message: `Failed to check the Forgejo CLI's login: ${output.stderr.trim() || 'fj whoami failed.'}`,
            loginHint,
        });
    }

    const token = await readFjKeysToken({
        keysPath,
        host,
        loginHint,
    });

    if (!token) {
        throw new ForgeAuthError({
            message: `The Forgejo CLI has no token for ${host}.`,
            loginHint,
        });
    }

    return token;
}
