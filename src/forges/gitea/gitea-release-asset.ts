import {defineShape} from 'object-shape-tester';
import {type ReleaseAsset} from '../../data/release-asset.js';

/**
 * Shape definition for a Gitea `Attachment`.
 *
 * @category Internal
 */
export const giteaReleaseAssetShape = defineShape({
    id: 0,
    name: '',
    size: 0,
    browser_download_url: '',
});

/**
 * Converts a Gitea `Attachment` to a {@link ReleaseAsset}.
 *
 * @category Internal
 */
export function mapGiteaReleaseAsset(asset: Readonly<typeof giteaReleaseAssetShape.runtimeType>) {
    return {
        id: String(asset.id),
        name: asset.name,
        size: asset.size,
        downloadUrl: asset.browser_download_url,
    } satisfies ReleaseAsset;
}
