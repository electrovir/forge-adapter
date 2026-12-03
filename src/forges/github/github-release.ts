import {createUtcFullDate} from 'date-vir';
import {defineShape, nullableShape} from 'object-shape-tester';
import {type Release} from '../../data/release.js';

/**
 * Shape definition for a GitHub REST release.
 *
 * @category Internal
 */
export const githubReleaseShape = defineShape({
    id: 0,
    tag_name: '',
    name: nullableShape(''),
    body: nullableShape(''),
    draft: false,
    prerelease: false,
    html_url: '',
    created_at: '',
    published_at: nullableShape(''),
});

/**
 * Converts a GitHub REST release to a {@link Release}.
 *
 * @category Internal
 */
export function mapGithubRelease(release: Readonly<typeof githubReleaseShape.runtimeType>) {
    return {
        id: `${release.id}`,
        tagName: release.tag_name,
        name: release.name || '',
        body: release.body || '',
        isDraft: release.draft,
        isPrerelease: release.prerelease,
        url: release.html_url,
        createdAt: createUtcFullDate(release.created_at),
        publishedAt: release.published_at ? createUtcFullDate(release.published_at) : undefined,
    } satisfies Release;
}
