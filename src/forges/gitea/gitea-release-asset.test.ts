import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mapGiteaReleaseAsset} from './gitea-release-asset.js';

describe(mapGiteaReleaseAsset.name, () => {
    it('maps an attachment', () => {
        assert.deepEquals(
            mapGiteaReleaseAsset({
                id: 9,
                name: 'notes.txt',
                size: 12,
                browser_download_url:
                    'https://gitea.example.com/example-owner/example-repo/releases/download/v1.0.0/notes.txt',
            }),
            {
                id: '9',
                name: 'notes.txt',
                size: 12,
                downloadUrl:
                    'https://gitea.example.com/example-owner/example-repo/releases/download/v1.0.0/notes.txt',
            },
        );
    });
});
