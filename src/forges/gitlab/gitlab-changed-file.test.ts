import {describe, itCases} from '@augment-vir/test';
import {ChangedFileStatus} from '../../data/changed-file.js';
import {mapGitlabChangedFile, type gitlabChangedFileShape} from './gitlab-changed-file.js';

const baseDiff = {
    old_path: 'a.txt',
    new_path: 'a.txt',
    a_mode: '100644',
    b_mode: '100644',
    diff: '@@ -1 +1 @@\n-a\n+b\n',
    new_file: false,
    renamed_file: false,
    deleted_file: false,
} satisfies typeof gitlabChangedFileShape.runtimeType;

describe(mapGitlabChangedFile.name, () => {
    itCases(mapGitlabChangedFile, [
        {
            it: 'maps a modified file with line counts',
            input: {
                diff: baseDiff,
                lineCount: {
                    additions: 1,
                    deletions: 1,
                },
            },
            expect: {
                path: 'a.txt',
                previousPath: undefined,
                status: ChangedFileStatus.Modified,
                additions: 1,
                deletions: 1,
                hasLineDiff: true,
            },
        },
        {
            it: 'maps an added file without diff stats',
            input: {
                diff: {
                    ...baseDiff,
                    new_file: true,
                },
                lineCount: undefined,
            },
            expect: {
                path: 'a.txt',
                previousPath: undefined,
                status: ChangedFileStatus.Added,
                additions: undefined,
                deletions: undefined,
                hasLineDiff: true,
            },
        },
        {
            it: 'maps a removed file',
            input: {
                diff: {
                    ...baseDiff,
                    deleted_file: true,
                },
                lineCount: undefined,
            },
            expect: {
                path: 'a.txt',
                previousPath: undefined,
                status: ChangedFileStatus.Removed,
                additions: undefined,
                deletions: undefined,
                hasLineDiff: true,
            },
        },
        {
            it: 'maps a renamed file with its previous path',
            input: {
                diff: {
                    ...baseDiff,
                    new_path: 'b.txt',
                    renamed_file: true,
                },
                lineCount: undefined,
            },
            expect: {
                path: 'b.txt',
                previousPath: 'a.txt',
                status: ChangedFileStatus.Renamed,
                additions: undefined,
                deletions: undefined,
                hasLineDiff: true,
            },
        },
        {
            it: 'maps a mode-only change',
            input: {
                diff: {
                    ...baseDiff,
                    b_mode: '100755',
                    diff: '',
                },
                lineCount: undefined,
            },
            expect: {
                path: 'a.txt',
                previousPath: undefined,
                status: ChangedFileStatus.Changed,
                additions: undefined,
                deletions: undefined,
                hasLineDiff: false,
            },
        },
        {
            it: 'has no line diff when GitLab collapsed it',
            input: {
                diff: {
                    ...baseDiff,
                    collapsed: true,
                },
                lineCount: undefined,
            },
            expect: {
                path: 'a.txt',
                previousPath: undefined,
                status: ChangedFileStatus.Modified,
                additions: undefined,
                deletions: undefined,
                hasLineDiff: false,
            },
        },
    ]);
});
