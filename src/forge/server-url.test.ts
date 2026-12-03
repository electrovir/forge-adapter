import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {parseServerUrl} from './server-url.js';

describe(parseServerUrl.name, () => {
    it('splits the sub-path from a normalized origin', () => {
        assert.deepEquals(
            [
                parseServerUrl(' http://LOCALHOST:3000/git/sub%20path/ '),
                parseServerUrl('https://example.com:443'),
            ],
            [
                {
                    host: 'localhost:3000',
                    origin: 'http://localhost:3000',
                    basePaths: [
                        'git',
                        'sub path',
                    ],
                },
                {
                    host: 'example.com',
                    origin: 'https://example.com',
                    basePaths: [],
                },
            ],
        );
    });
    it('rejects a URL that is not a plain HTTP(S) root', () => {
        [
            'example.com',
            'ssh://example.com/git',
            'https://',
            'https://example.com/git?tab=1',
            'https://example.com/git#top',
        ].forEach((serverUrl) => {
            assert.throws(() => parseServerUrl(serverUrl), {
                matchMessage: 'Invalid server URL',
            });
        });
    });
});
