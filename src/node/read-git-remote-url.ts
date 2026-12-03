import {runCommand as defaultRunCommand} from './run-command.js';

/**
 * Reads a remote's URL via `git remote get-url`.
 *
 * @category Internal
 * @throws `Error` When `cwd` isn't in a git repo or the remote doesn't exist.
 */
export async function readGitRemoteUrl({
    cwd,
    remoteName,
    runCommand = defaultRunCommand,
}: Readonly<{
    cwd: string | undefined;
    remoteName: string;
    runCommand?: typeof defaultRunCommand | undefined;
}>) {
    const output = await runCommand({
        command: 'git',
        args: [
            'remote',
            'get-url',
            remoteName,
        ],
        cwd,
    });

    if (output.exitCode !== 0) {
        throw new Error(`Failed to read git remote '${remoteName}': ${output.stderr.trim()}`);
    }

    return output.stdout.trim();
}
