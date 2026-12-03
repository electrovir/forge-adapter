import {fullDateShape} from 'date-vir';
import {defineShape, optionalShape} from 'object-shape-tester';

/**
 * Shape definition for {@link Release}.
 *
 * @category Internal
 */
export const releaseShape = defineShape({
    /** Opaque. Only pass it back to the same forge. */
    id: '',
    tagName: '',
    /** Empty when the release has no title. */
    name: '',
    /** Raw markdown. */
    body: '',
    isDraft: false,
    isPrerelease: false,
    /** The release's web page. */
    url: '',
    createdAt: fullDateShape,
    /** `undefined` for drafts. */
    publishedAt: optionalShape(fullDateShape, {
        alsoUndefined: true,
    }),
});

/**
 * A release attached to a git tag.
 *
 * @category Internal
 */
export type Release = typeof releaseShape.runtimeType;
