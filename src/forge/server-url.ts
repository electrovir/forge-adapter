import {parseUrl} from 'url-vir';

/**
 * Where a forge server is served from, split so that API and web paths can be appended under its
 * sub-path. `buildUrl` from `url-vir` replaces a base URL's path instead of appending to it, so the
 * sub-path is kept apart from the origin.
 *
 * @category Internal
 */
export type ServerUrl = {
    /** Scheme, host, and port, such as `http://localhost:3000`. */
    origin: string;
    /** The sub-path the server is installed under, such as `['git']`. Empty for most servers. */
    basePaths: ReadonlyArray<string>;
};

/**
 * Parses a forge server's root URL, such as `http://localhost:3000` or `https://example.com/git`.
 *
 * @category Util
 * @example
 *
 * ```ts
 * parseServerUrl('https://example.com/git/');
 * // {host: 'example.com', origin: 'https://example.com', basePaths: ['git']}
 * ```
 *
 * @returns `host` is lowercased and keeps the port unless it's the scheme's default.
 * @throws `Error` When `serverUrl` isn't an HTTP(S) URL or has a query or hash.
 */
export function parseServerUrl(serverUrl: string) {
    const url = parseUrl(serverUrl.trim());
    const protocol = url.protocol.toLowerCase();
    const hostname = url.hostname.toLowerCase();
    const isDefaultPort =
        !url.port ||
        (protocol === 'http' && url.port === '80') ||
        (protocol === 'https' && url.port === '443');

    if (!hostname || !/^https?$/.test(protocol) || url.search || url.hash) {
        throw new Error(
            `Invalid server URL '${serverUrl}'. Use an HTTP(S) URL with no query or hash, such as 'https://example.com/git'.`,
        );
    }

    const host = isDefaultPort ? hostname : `${hostname}:${url.port}`;

    return {
        host,
        origin: `${protocol}://${host}`,
        basePaths: url.paths
            .filter((segment) => !!segment)
            .map((segment) => decodeURIComponent(segment)),
    };
}
