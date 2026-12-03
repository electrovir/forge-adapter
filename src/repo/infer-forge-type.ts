import {getObjectTypedEntries, type PartialWithUndefined} from '@augment-vir/common';
import {defaultForgeHosts, type ForgeType} from '../data/forge-type.js';

/**
 * SSH-only host names that GitHub and GitLab.com serve git over SSH from (on port 443), mapped to
 * the web and API host of the same forge.
 *
 * @category Internal
 */
export const sshHostAliases: Readonly<Record<string, string>> = {
    'ssh.github.com': 'github.com',
    // cspell:word altssh
    'altssh.gitlab.com': 'gitlab.com',
};

/**
 * Guesses which forge serves `host`. Self-hosted forges can't be recognized from their host alone,
 * so list them in `knownHosts`.
 *
 * @category Util
 * @returns `undefined` when the host isn't recognized.
 */
export function inferForgeType({
    host,
    knownHosts,
}: Readonly<
    {
        host: string;
    } & PartialWithUndefined<{
        /**
         * Checked before the built-in hosts. Keys are compared case-insensitively. A key without a
         * port also matches `host` with any port.
         */
        knownHosts: Readonly<Record<string, ForgeType>>;
    }>
>) {
    const lowercaseHost = host.toLowerCase();
    const aliasedHost = sshHostAliases[lowercaseHost] || lowercaseHost;
    const candidateHosts = [
        aliasedHost,
        aliasedHost.replace(/:\d+$/, ''),
    ];
    const hostTypes = [
        ...getObjectTypedEntries(knownHosts || {}).map(
            ([
                knownHost,
                forgeType,
            ]) => {
                return {
                    host: knownHost.toLowerCase(),
                    forgeType,
                };
            },
        ),
        ...getObjectTypedEntries(defaultForgeHosts).map(
            ([
                forgeType,
                defaultHost,
            ]) => {
                return {
                    host: defaultHost,
                    forgeType,
                };
            },
        ),
    ];

    return candidateHosts
        .map((candidateHost) => hostTypes.find((hostType) => hostType.host === candidateHost))
        .find((match) => !!match)?.forgeType;
}
