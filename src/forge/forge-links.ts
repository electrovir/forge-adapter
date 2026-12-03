import {buildUrl} from 'url-vir';
import {ForgeType} from '../data/forge-type.js';
import {type RepoRef} from '../data/repo-ref.js';
import {RepoRequiredError} from '../errors/repo-required.error.js';
import {type ServerUrl} from './server-url.js';

/**
 * Params for {@link ForgeLinks.compare}.
 *
 * @category Internal
 */
export type CompareLinkParams = {
    /** A branch, tag, or commit sha. */
    baseRef: string;
    /** A branch, tag, or commit sha. */
    headRef: string;
};

/**
 * Web page URLs in the forge's repo, built without a request. Nothing checks that the pages exist.
 *
 * @category Internal
 */
export type ForgeLinks = {
    /** The repo's home page. */
    repo(): string;
    /** A pull request's page, a merge request's on GitLab. */
    pullRequest(pullRequestNumber: number): string;
    /** The changes from `baseRef` to `headRef` since they diverged (a three-dot comparison). */
    compare(params: Readonly<CompareLinkParams>): string;
    /** The release for a tag. Works for drafts too, but only for users who can see them. */
    releaseForTag(tagName: string): string;
};

type RepoPathBuilders = {
    [Link in Exclude<keyof ForgeLinks, 'repo'>]: (
        ...params: Parameters<ForgeLinks[Link]>
    ) => ReadonlyArray<string>;
};

const sharedPathBuilders: Readonly<RepoPathBuilders> = {
    pullRequest(pullRequestNumber) {
        return [
            'pulls',
            String(pullRequestNumber),
        ];
    },
    compare({baseRef, headRef}) {
        return [
            'compare',
            `${baseRef}...${headRef}`,
        ];
    },
    releaseForTag(tagName) {
        return [
            'releases',
            'tag',
            tagName,
        ];
    },
};

/** Path segments after the repo's own `owner/name` path. */
const repoPathBuilders: Readonly<Record<ForgeType, Readonly<RepoPathBuilders>>> = {
    [ForgeType.Github]: {
        pullRequest(pullRequestNumber) {
            return [
                'pull',
                String(pullRequestNumber),
            ];
        },
        compare: sharedPathBuilders.compare,
        releaseForTag: sharedPathBuilders.releaseForTag,
    },
    [ForgeType.Gitea]: sharedPathBuilders,
    [ForgeType.Forgejo]: sharedPathBuilders,
    [ForgeType.Gitlab]: {
        pullRequest(pullRequestNumber) {
            return [
                '-',
                'merge_requests',
                String(pullRequestNumber),
            ];
        },
        compare(params) {
            return [
                '-',
                ...sharedPathBuilders.compare(params),
            ];
        },
        releaseForTag(tagName) {
            return [
                '-',
                'releases',
                tagName,
            ];
        },
    },
};

/**
 * Branch and tag names often hold `/`, which every forge's web routes take as-is, so only the rest
 * is encoded.
 */
function encodePathSegment(segment: string) {
    return encodeURIComponent(segment).replaceAll('%2F', '/');
}

/**
 * Params for {@link createForgeLinks}.
 *
 * @category Internal
 */
export type CreateForgeLinksParams = Readonly<{
    forgeType: ForgeType;
    host: string;
    serverUrl: Readonly<ServerUrl>;
    repo: Readonly<RepoRef> | undefined;
}>;

function buildRepoUrl(
    {forgeType, host, serverUrl, repo}: CreateForgeLinksParams,
    paths: ReadonlyArray<string>,
) {
    if (!repo) {
        throw new RepoRequiredError({
            forgeType,
            host,
        });
    }
    return buildUrl(serverUrl.origin, {
        paths: [
            ...serverUrl.basePaths,
            repo.owner,
            repo.name,
            ...paths,
        ].map((path) => encodePathSegment(path)),
    }).href;
}

/**
 * Creates the {@link ForgeLinks} for a forge's repo.
 *
 * @category Internal
 * @throws {@link RepoRequiredError} From every link when `repo` is `undefined`.
 */
export function createForgeLinks(params: CreateForgeLinksParams): ForgeLinks {
    const pathBuilders = repoPathBuilders[params.forgeType];

    return {
        repo() {
            return buildRepoUrl(params, []);
        },
        pullRequest(pullRequestNumber) {
            return buildRepoUrl(params, pathBuilders.pullRequest(pullRequestNumber));
        },
        compare(compareParams) {
            return buildRepoUrl(params, pathBuilders.compare(compareParams));
        },
        releaseForTag(tagName) {
            return buildRepoUrl(params, pathBuilders.releaseForTag(tagName));
        },
    };
}
