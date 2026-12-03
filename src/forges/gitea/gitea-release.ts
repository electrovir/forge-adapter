import {createUtcFullDate} from 'date-vir';
import {defineShape, nullableShape} from 'object-shape-tester';
import {type Release} from '../../data/release.js';

/**
 * Shape definition for a Gitea `Release`.
 *
 * @category Internal
 */
export const giteaReleaseShape = defineShape({
    id: 0,
    tag_name: '',
    name: '',
    body: '',
    draft: false,
    prerelease: false,
    html_url: '',
    created_at: '',
    /** `null` for drafts on Gitea. Forgejo sets it to the creation time, even on drafts. */
    published_at: nullableShape(''),
});

/**
 * Converts a Gitea `Release` to a {@link Release}.
 *
 * @category Internal
 */
export function mapGiteaRelease(release: Readonly<typeof giteaReleaseShape.runtimeType>) {
    return {
        id: String(release.id),
        tagName: release.tag_name,
        name: release.name,
        body: release.body,
        isDraft: release.draft,
        isPrerelease: release.prerelease,
        url: release.html_url,
        createdAt: createUtcFullDate(release.created_at),
        publishedAt:
            release.draft || !release.published_at
                ? undefined
                : createUtcFullDate(release.published_at),
    } satisfies Release;
}
