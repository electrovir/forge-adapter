import {defineShape} from 'object-shape-tester';

/**
 * Shape definition for {@link ReleaseAsset}.
 *
 * @category Internal
 */
export const releaseAssetShape = defineShape({
    /** Opaque. Only pass it back to the same forge. */
    id: '',
    name: '',
    /** In bytes. */
    size: 0,
    /** Downloads the file itself, not a web page about it. */
    downloadUrl: '',
});

/**
 * A file attached to a release.
 *
 * @category Internal
 */
export type ReleaseAsset = typeof releaseAssetShape.runtimeType;
