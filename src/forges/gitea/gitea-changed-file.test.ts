import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {ChangedFileStatus} from '../../data/changed-file.js';
import {mapGiteaChangedFile} from './gitea-changed-file.js';

describe(mapGiteaChangedFile.name, () => {
    it('maps every status Gitea reports', () => {
        assert.deepEquals(
            [
                'added',
                'deleted',
                'copied',
                'renamed',
                'changed',
                'unchanged',
            ].map((status) => {
                return mapGiteaChangedFile({
                    filename: 'src/new.ts',
                    previous_filename: 'src/old.ts',
                    status,
                    additions: 2,
                    deletions: 1,
                });
            }),
            [
                ChangedFileStatus.Added,
                ChangedFileStatus.Removed,
                ChangedFileStatus.Copied,
                ChangedFileStatus.Renamed,
                ChangedFileStatus.Modified,
                ChangedFileStatus.Modified,
            ].map((status) => {
                return {
                    path: 'src/new.ts',
                    previousPath:
                        status === ChangedFileStatus.Copied || status === ChangedFileStatus.Renamed
                            ? 'src/old.ts'
                            : undefined,
                    status,
                    additions: 2,
                    deletions: 1,
                    hasLineDiff: true,
                };
            }),
        );
    });
    it('reports no line diff when there are no counts or no changed lines', () => {
        assert.deepEquals(
            [
                {},
                {
                    additions: 0,
                    deletions: 0,
                },
            ].map((counts) => {
                return mapGiteaChangedFile({
                    filename: 'logo.png',
                    status: 'renamed',
                    ...counts,
                }).hasLineDiff;
            }),
            [
                false,
                false,
            ],
        );
    });
});
