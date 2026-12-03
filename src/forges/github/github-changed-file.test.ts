import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {ChangedFileStatus} from '../../data/changed-file.js';
import {GithubChangedFileStatus, mapGithubChangedFile} from './github-changed-file.js';

describe(mapGithubChangedFile.name, () => {
    it('maps a renamed file with a patch', () => {
        assert.deepEquals(
            mapGithubChangedFile({
                filename: 'src/new.ts',
                status: GithubChangedFileStatus.Renamed,
                additions: 2,
                deletions: 1,
                patch: '@@ -1 +1,2 @@',
                previous_filename: 'src/old.ts',
            }),
            {
                path: 'src/new.ts',
                previousPath: 'src/old.ts',
                status: ChangedFileStatus.Renamed,
                additions: 2,
                deletions: 1,
                hasLineDiff: true,
            },
        );
    });

    it('has no line diff without a patch', () => {
        assert.deepEquals(
            mapGithubChangedFile({
                filename: 'image.png',
                status: GithubChangedFileStatus.Unchanged,
                additions: 0,
                deletions: 0,
                patch: undefined,
                previous_filename: undefined,
            }),
            {
                path: 'image.png',
                previousPath: undefined,
                status: ChangedFileStatus.Modified,
                additions: 0,
                deletions: 0,
                hasLineDiff: false,
            },
        );
    });
});
