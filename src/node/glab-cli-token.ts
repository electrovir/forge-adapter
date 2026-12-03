// cspell:words glab

import {wrapInTry} from '@augment-vir/common';
import {createUtcFullDate} from 'date-vir';
import {checkValidShape, defineShape, exactShape, optionalShape} from 'object-shape-tester';
import {type ForgeCredential} from '../auth/auth.js';
import {ForgeAuthError} from '../errors/forge-auth.error.js';
import {runCommand as defaultRunCommand} from './run-command.js';

const successShape = defineShape({
    type: exactShape('success'),
    token: {
        /** `pat`, `oauth2`, or `job-token`. */
        type: '',
        token: '',
        /** An ISO 8601 string. */
        expiry_timestamp: optionalShape('', {
            alsoUndefined: true,
        }),
    },
});

const errorShape = defineShape({
    type: exactShape('error'),
    message: '',
});

/**
 * Reads the GitLab CLI's token via `glab auth credential-helper`, which needs glab 1.85.0 or newer.
 * Unlike `glab config get token`, it refreshes an expired OAuth token first. Includes the token's
 * expiry when glab reports one.
 *
 * @category Internal
 * @throws {@link ForgeAuthError} When `glab` isn't installed, is too old, or isn't logged into
 *   `host`.
 */
export async function readGlabCliToken({
    host,
    loginHint,
    runCommand = defaultRunCommand,
}: Readonly<{
    host: string | undefined;
    loginHint: string;
    runCommand?: typeof defaultRunCommand | undefined;
}>): Promise<ForgeCredential> {
    const output = await runCommand({
        command: 'glab',
        args: [
            'auth',
            'credential-helper',
            /**
             * Glab picks the host from `--repo`, or else from the current directory's git remote.
             * Only the host of a full URL is read, so the path is a placeholder.
             */
            ...(host
                ? [
                      '--repo',
                      `https://${host}/forge-adapter/placeholder`,
                  ]
                : []),
        ],
    });
    /** Login failures exit 0 with an `error` response, so stdout decides, not the exit code. */
    const response: unknown = wrapInTry(() => JSON.parse(output.stdout), {
        fallbackValue: undefined,
    });

    if (checkValidShape(response, successShape)) {
        if (response.token.type === 'job-token') {
            throw new ForgeAuthError({
                message:
                    'The GitLab CLI is using a CI job token, which only works with the JOB-TOKEN header.',
                loginHint,
            });
        }
        return {
            token: response.token.token,
            ...(response.token.expiry_timestamp
                ? {
                      expiresAt: createUtcFullDate(response.token.expiry_timestamp),
                  }
                : {}),
        };
    }

    throw new ForgeAuthError({
        message: `Failed to read a token from the GitLab CLI: ${
            checkValidShape(response, errorShape)
                ? response.message
                : output.stderr.trim() ||
                  'no token printed. `glab auth credential-helper` needs glab 1.85.0 or newer.'
        }`,
        loginHint,
    });
}
