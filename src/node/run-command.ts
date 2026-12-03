import {check} from '@augment-vir/assert';
import {type PartialWithUndefined} from '@augment-vir/common';
import {execFile} from 'node:child_process';

/**
 * Output from {@link runCommand}.
 *
 * @category Internal
 */
export type CommandOutput = {
    stdout: string;
    stderr: string;
    /**
     * `undefined` when the command didn't exit on its own, such as when it isn't installed or was
     * killed by a signal.
     */
    exitCode: number | undefined;
};

/**
 * Same as `execFile` from `node:child_process` but never rejects: failures are reported through
 * `exitCode` and `stderr`.
 *
 * @category Internal
 */
export async function runCommand({
    command,
    args,
    cwd,
    stdin,
}: Readonly<
    {
        command: string;
        args: ReadonlyArray<string>;
    } & PartialWithUndefined<{
        cwd: string;
        /** Written to the command's stdin, which is then closed. */
        stdin: string;
    }>
>) {
    return await new Promise<CommandOutput>((resolve) => {
        const child = execFile(
            command,
            args,
            {
                cwd,
            },
            (error, stdout, stderr) => {
                resolve({
                    stdout,
                    stderr: stderr || error?.message || '',
                    exitCode: error ? (check.isNumber(error.code) ? error.code : undefined) : 0,
                });
            },
        );
        /**
         * The exit result already reports a failure; a command that exits early closes stdin with
         * `EPIPE`.
         */
        child.stdin?.on('error', () => {});
        child.stdin?.end(stdin);
    });
}
