import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readTestRepos} from './test-repos.mock.js';

describe(readTestRepos.name, () => {
    it('reads a config file', async () => {
        const configPath = join(await mkdtemp(join(tmpdir(), 'test-repos-')), 'test-repos.json');
        await writeFile(
            configPath,
            JSON.stringify({
                github: {
                    owner: 'example-owner',
                    name: 'example-repo',
                    pullRequestNumber: 1,
                },
                selfHosted: {
                    gitea: {
                        serverUrl: 'http://localhost:3000/git',
                        owner: 'example-owner',
                        name: 'example-repo',
                        pullRequestNumber: 2,
                    },
                },
            }),
        );

        assert.deepEquals(
            await readTestRepos({
                configPath,
            }),
            {
                github: {
                    owner: 'example-owner',
                    name: 'example-repo',
                    pullRequestNumber: 1,
                },
                selfHosted: {
                    gitea: {
                        serverUrl: 'http://localhost:3000/git',
                        owner: 'example-owner',
                        name: 'example-repo',
                        pullRequestNumber: 2,
                    },
                },
            },
        );
    });
    it('resolves to an empty config when the file is missing', async () => {
        assert.deepEquals(
            await readTestRepos({
                configPath: join(tmpdir(), 'missing-test-repos-config.json'),
            }),
            {},
        );
    });
    it('rejects an invalid config', async () => {
        const configPath = join(await mkdtemp(join(tmpdir(), 'test-repos-')), 'test-repos.json');
        await writeFile(
            configPath,
            JSON.stringify({
                github: {
                    owner: 'example-owner',
                },
            }),
        );

        await assert.throws(
            readTestRepos({
                configPath,
            }),
        );
    });
    it('reads the default config path', async () => {
        assert.isObject(await readTestRepos());
    });
});
