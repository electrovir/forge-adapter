import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {ForgeType} from '../data/forge-type.js';
import {RepoRequiredError} from '../errors/repo-required.error.js';
import {createForgeLinks} from './forge-links.js';

describe(createForgeLinks.name, () => {
    it('builds GitHub links', () => {
        const links = createForgeLinks({
            forgeType: ForgeType.Github,
            host: 'github.com',
            serverUrl: {
                origin: 'https://github.com',
                basePaths: [],
            },
            repo: {
                host: 'github.com',
                owner: 'example-owner',
                name: 'example-repo',
            },
        });

        assert.deepEquals(
            [
                links.repo(),
                links.pullRequest(12),
                links.compare({
                    baseRef: 'v1.0.0',
                    headRef: 'release/v1.1.0',
                }),
                links.releaseForTag('v1.1.0'),
            ],
            [
                'https://github.com/example-owner/example-repo',
                'https://github.com/example-owner/example-repo/pull/12',
                'https://github.com/example-owner/example-repo/compare/v1.0.0...release/v1.1.0',
                'https://github.com/example-owner/example-repo/releases/tag/v1.1.0',
            ],
        );
    });
    it('builds links under a sub-path on plain HTTP', () => {
        const links = createForgeLinks({
            forgeType: ForgeType.Gitea,
            host: 'localhost:3000',
            serverUrl: {
                origin: 'http://localhost:3000',
                basePaths: [
                    'git',
                ],
            },
            repo: {
                host: 'localhost:3000',
                owner: 'example-owner',
                name: 'example-repo',
            },
        });

        assert.strictEquals(
            links.pullRequest(3),
            'http://localhost:3000/git/example-owner/example-repo/pulls/3',
        );
    });
    it('throws without a repo', () => {
        assert.throws(
            () => {
                return createForgeLinks({
                    forgeType: ForgeType.Gitea,
                    host: 'gitea.example.com',
                    serverUrl: {
                        origin: 'https://gitea.example.com',
                        basePaths: [],
                    },
                    repo: undefined,
                }).pullRequest(1);
            },
            {
                matchConstructor: RepoRequiredError,
            },
        );
    });
});
