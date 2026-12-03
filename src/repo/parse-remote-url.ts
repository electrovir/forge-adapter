import {assertWrap} from '@augment-vir/assert';
import {parseUrl} from 'url-vir';
import {sshHostAliases} from './infer-forge-type.js';

/**
 * Git only reads `host:path` as an scp-style remote when no `/` comes before the first `:`. A
 * bracketed host is an IPv6 address.
 */
const scpRemoteRegExp = /^(?:[^@/\s]+@)?(\[[^\]/\s]+\]|[^:/\s[\]]+):(?!\/\/)(.+)$/;
const urlSchemeRegExp = /^[a-z][a-z\d+.-]*:\/\//i;
const defaultHttpPorts: Readonly<Record<string, string>> = {
    http: '80',
    https: '443',
};

/**
 * Parses a git remote URL in any of the forms git accepts: `git@host:owner/name.git`,
 * `ssh://git@host:22/owner/name.git`, `https://host/owner/name`, and so on.
 *
 * @category Util
 * @example
 *
 * ```ts
 * parseRemoteUrl('git@github.com:electrovir/forge-adapter.git');
 * // {host: 'github.com', owner: 'electrovir', name: 'forge-adapter'}
 * ```
 *
 * An SSH-only alias host, such as `ssh.github.com`, resolves to its forge's web host.
 *
 * @returns `undefined` when `remoteUrl` isn't a recognizable repo URL, such as a local path.
 */
export function parseRemoteUrl(remoteUrl: string) {
    const trimmed = remoteUrl.trim();
    const scpMatch = scpRemoteRegExp.exec(trimmed);

    if (scpMatch) {
        const [
            ,
            host,
            path,
        ] = assertWrap.isLengthAtLeast(scpMatch, 3);
        /** On Windows, git reads a single letter before the `:` as a drive, such as `C:/repo`. */
        return host.length === 1
            ? undefined
            : createRepoRef({
                  host,
                  path,
              });
    } else if (urlSchemeRegExp.test(trimmed)) {
        const url = parseUrl(trimmed);
        /** An SSH port is only for connecting, it isn't part of the forge's web or API host. */
        const isHttp = url.protocol === 'http' || url.protocol === 'https';

        return createRepoRef({
            host: isHttp && url.port !== defaultHttpPorts[url.protocol] ? url.host : url.hostname,
            path: url.pathname,
        });
    } else {
        return undefined;
    }
}

function createRepoRef({host, path}: Readonly<{host: string; path: string}>) {
    const segments = path
        .replace(/\.git\/?$/, '')
        .split('/')
        .filter(Boolean);
    const name = segments.at(-1);

    if (!host || !name || segments.length < 2) {
        return undefined;
    }

    const lowercaseHost = host.toLowerCase();

    return {
        host: sshHostAliases[lowercaseHost] || lowercaseHost,
        owner: segments.slice(0, -1).join('/'),
        name,
    };
}
