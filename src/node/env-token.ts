import {env} from 'node:process';

/**
 * Reads the first set and non-empty environment variable out of `variableNames`.
 *
 * @category Internal
 */
export function readEnvToken({
    variableNames,
    environment = env,
}: Readonly<{
    variableNames: ReadonlyArray<string>;
    environment?: Readonly<Record<string, string | undefined>> | undefined;
}>) {
    return variableNames.map((variableName) => environment[variableName]?.trim()).find(Boolean);
}
