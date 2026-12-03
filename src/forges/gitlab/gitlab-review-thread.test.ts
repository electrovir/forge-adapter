import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {createGitlabNote} from './gitlab-responses.mock.js';
import {mapGitlabReviewThreads} from './gitlab-review-thread.js';

describe(mapGitlabReviewThreads.name, () => {
    it('marks a thread whose first note is positioned on a file as file level', () => {
        const threads = mapGitlabReviewThreads({
            discussions: [
                {
                    id: 'file-thread',
                    notes: [
                        {
                            note: createGitlabNote({
                                type: 'DiffNote',
                                resolvable: true,
                                position: {
                                    position_type: 'file',
                                    head_sha: 'abc',
                                    old_path: 'src/index.ts',
                                    new_path: 'src/index.ts',
                                    new_line: null,
                                },
                            }),
                            reactions: [],
                        },
                    ],
                },
                {
                    id: 'line-thread',
                    notes: [
                        {
                            note: createGitlabNote({
                                type: 'DiffNote',
                                resolvable: true,
                                position: {
                                    position_type: 'text',
                                    head_sha: 'abc',
                                    old_path: 'src/index.ts',
                                    new_path: 'src/index.ts',
                                    new_line: 3,
                                },
                            }),
                            reactions: [],
                        },
                    ],
                },
                {
                    id: 'general-thread',
                    notes: [
                        {
                            note: createGitlabNote(),
                            reactions: [],
                        },
                    ],
                },
            ],
            headSha: 'abc',
            canResolve: true,
            mergeRequestUrl:
                'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/5',
        });

        assert.deepEquals(
            threads.map((thread) => {
                return {
                    id: thread.id,
                    isFileLevel: thread.isFileLevel,
                    line: thread.line,
                };
            }),
            [
                {
                    id: 'file-thread',
                    isFileLevel: true,
                    line: undefined,
                },
                {
                    id: 'line-thread',
                    isFileLevel: false,
                    line: 3,
                },
                {
                    id: 'general-thread',
                    isFileLevel: false,
                    line: undefined,
                },
            ],
        );
    });
});
