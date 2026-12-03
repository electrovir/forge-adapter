import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {defineShape} from 'object-shape-tester';
import {AuthType} from '../auth/auth.js';
import {GithubForge} from '../forges/github/github-forge.js';
import {createMockFetch} from '../http/create-mock-fetch.mock.js';
import {RestGitForge} from './rest-git-forge.js';

describe(RestGitForge.name, () => {
    it('sends encoded path segments', async () => {
        const fetch = createMockFetch([
            Response.json({}),
        ]);
        await new GithubForge({
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
            fetch,
        }).rest({
            method: 'GET',
            paths: [
                'repos',
                'a/b',
                'c d',
            ],
            responseShape: defineShape({}),
        });

        assert.strictEquals(fetch.requests[0]?.url, 'https://api.github.com/repos/a%2Fb/c%20d');
    });
    it('refuses dot path segments that would leave the API root', async () => {
        const fetch = createMockFetch([]);
        const forge = new GithubForge({
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
            fetch,
        });

        await Promise.all(
            [
                '..',
                '.',
            ].map(async (segment) => {
                await assert.throws(
                    forge.rest({
                        method: 'GET',
                        paths: [
                            'repos',
                            segment,
                        ],
                        responseShape: defineShape({}),
                    }),
                    {
                        matchMessage: 'path segment',
                    },
                );
            }),
        );
        assert.isLengthExactly(fetch.requests, 0);
    });
});
