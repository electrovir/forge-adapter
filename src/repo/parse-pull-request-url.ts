import {assertWrap} from '@augment-vir/assert';
import {type PartialWithUndefined} from '@augment-vir/common';
import {parseUrl} from 'url-vir';
import {ForgeType} from '../data/forge-type.js';
import {type RepoRef} from '../data/repo-ref.js';
import {inferForgeType} from './infer-forge-type.js';

/**
 * What {@link parsePullRequestUrl} reads from a pull request URL.
 *
 * @category Internal
 */
export type ParsedPullRequestUrl = {
    /**
     * `undefined` when the URL style (`/pulls/`) fits more than one forge and the host isn't in
     * `knownHosts`.
     */
    forgeType: ForgeType | undefined;
    repo: RepoRef;
    pullRequestNumber: number;
};

const urlMarkers: ReadonlyArray<{
    marker: ReadonlyArray<string>;
    forgeType: ForgeType | undefined;
    isNestedOwner: boolean;
}> = [
    {
        marker: [
            '-',
            'merge_requests',
        ],
        forgeType: ForgeType.Gitlab,
        isNestedOwner: true,
    },
    {
        marker: [
            'merge_requests',
        ],
        forgeType: ForgeType.Gitlab,
        isNestedOwner: true,
    },
    {
        marker: [
            'pull',
        ],
        forgeType: ForgeType.Github,
        isNestedOwner: false,
    },
    {
        marker: [
            'pulls',
        ],
        forgeType: undefined,
        isNestedOwner: false,
    },
];

/**
 * Parses a pull request's web page URL: GitHub `/owner/name/pull/1`, GitLab
 * `/group/subgroup/name/-/merge_requests/1` (the `-/` is optional), or Gitea and Forgejo
 * `/owner/name/pulls/1`. Trailing path segments such as `/files`, the query, and the hash are
 * ignored. Pure: never touches the network.
 *
 * Gitea and Forgejo can be installed under a sub-path, so the repo is the two segments before
 * `/pulls/`. The same sub-path on GitHub or GitLab is not supported.
 *
 * @category Util
 * @example
 *
 * ```ts
 * parsePullRequestUrl({url: 'https://github.com/electrovir/forge-adapter/pull/4'});
 * // {forgeType: 'github', repo: {host: 'github.com', owner: 'electrovir', name: 'forge-adapter'}, pullRequestNumber: 4}
 * ```
 *
 * @returns `undefined` when `url` isn't a pull request URL.
 */
export function parsePullRequestUrl({
    url,
    knownHosts,
}: Readonly<
    {
        url: string;
    } & PartialWithUndefined<{
        /** Same as the `knownHosts` of `inferForgeType`, which decides the forge for `/pulls/`. */
        knownHosts: Readonly<Record<string, ForgeType>>;
    }>
>): ParsedPullRequestUrl | undefined {
    const parsed = parseHttpUrl(url);

    if (!parsed) {
        return undefined;
    }

    const segments = parsed.pathname.split('/').filter((segment) => !!segment);

    /** The number is the segment right after the marker; anything after it is trailing. */
    const match = urlMarkers
        .map((candidate) => {
            const markerIndex = segments.findLastIndex((_segment, index) => {
                return candidate.marker.every((part, offset) => segments[index + offset] === part);
            });
            const numberText = segments[markerIndex + candidate.marker.length];
            return {
                candidate,
                markerIndex,
                numberText,
            };
        })
        .find(({markerIndex, numberText}) => {
            return markerIndex >= 2 && !!numberText && /^\d+$/.test(numberText);
        });

    if (!match) {
        return undefined;
    }

    const pullRequestNumber = Number(match.numberText);
    const ownerAndName = match.candidate.isNestedOwner
        ? segments.slice(0, match.markerIndex)
        : segments.slice(match.markerIndex - 2, match.markerIndex);

    if (
        pullRequestNumber < 1 ||
        !Number.isSafeInteger(pullRequestNumber) ||
        ownerAndName.length < 2
    ) {
        return undefined;
    }

    const host = parsed.host.toLowerCase();
    const name = assertWrap.isDefined(ownerAndName.at(-1));
    const forgeType =
        match.candidate.forgeType ||
        narrowToGitea(
            inferForgeType({
                host,
                knownHosts,
            }),
        );

    return {
        forgeType,
        repo: {
            host,
            owner: ownerAndName.slice(0, -1).join('/'),
            name,
        },
        pullRequestNumber,
    };
}

function narrowToGitea(forgeType: ForgeType | undefined) {
    return forgeType === ForgeType.Gitea || forgeType === ForgeType.Forgejo ? forgeType : undefined;
}

function parseHttpUrl(url: string) {
    const parsed = parseUrl(url.trim());
    return /^https?$/.test(parsed.protocol) ? parsed : undefined;
}
