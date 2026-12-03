import {type CommandOutput, type runCommand} from './run-command.js';

/** A fake {@link runCommand} that records its calls and always answers with `output`. */
export function createRunCommand(output: Readonly<CommandOutput>) {
    const calls: Parameters<typeof runCommand>[0][] = [];

    return {
        calls,
        async runCommand(this: void, params: Parameters<typeof runCommand>[0]) {
            calls.push(params);
            return await Promise.resolve(output);
        },
    };
}
