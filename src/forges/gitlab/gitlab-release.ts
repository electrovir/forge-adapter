import {createUtcFullDate} from 'date-vir';
import {defineShape, nullableShape} from 'object-shape-tester';
import {type Release} from '../../data/release.js';

/**
 * Shape definition for a GitLab release.
 *
 * @category Internal
 */
export const gitlabReleaseShape = defineShape({
    tag_name: '',
    name: nullableShape(''),
    description: nullableShape(''),
    created_at: '',
    /** Can be in the future, for an upcoming release. */
    released_at: nullableShape(''),
    _links: {
        /** The release's web page. */
        self: '',
    },
});

/**
 * Converts a GitLab release to a {@link Release}. GitLab releases have no id, drafts, or
 * prereleases, so the id is the tag name.
 *
 * @category Internal
 */
export function mapGitlabRelease(release: Readonly<typeof gitlabReleaseShape.runtimeType>) {
    return {
        id: release.tag_name,
        tagName: release.tag_name,
        name: release.name || '',
        body: release.description || '',
        isDraft: false,
        isPrerelease: false,
        url: release._links.self,
        createdAt: createUtcFullDate(release.created_at),
        publishedAt: release.released_at ? createUtcFullDate(release.released_at) : undefined,
    } satisfies Release;
}
