import {mapEnumToObject, type PartialWithUndefined} from '@augment-vir/common';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {assertWrapValidShape, defineShape, optionalShape} from 'object-shape-tester';
import {ForgeType} from '../data/forge-type.js';

const testRepoShape = defineShape({
    host: optionalShape('', {
        alsoUndefined: true,
    }),
    /** Passed as the forge's `serverUrl`, for a server on plain HTTP or under a sub-path. */
    serverUrl: optionalShape('', {
        alsoUndefined: true,
    }),
    owner: '',
    name: '',
    /** An open pull request that tests may review, comment on, and edit. */
    pullRequestNumber: 0,
});

function mapTestRepoShapes() {
    return mapEnumToObject(ForgeType, () => {
        return optionalShape(testRepoShape, {
            alsoUndefined: true,
        });
    });
}

/**
 * Shape definition for {@link TestRepos}.
 *
 * @category Internal
 */
export const testReposShape = defineShape({
    ...mapTestRepoShapes(),
    /** Repos on self-hosted servers, run in addition to the ones on public hosts. */
    selfHosted: optionalShape(mapTestRepoShapes(), {
        alsoUndefined: true,
    }),
});

/**
 * Repos that live tests may write to, one per forge type. Forge types without an entry skip their
 * live tests.
 *
 * @category Internal
 */
export type TestRepos = typeof testReposShape.runtimeType;

/**
 * Reads the live test repos config. Resolves to an empty config when the file doesn't exist, such
 * as in CI.
 *
 * @category Internal
 */
export async function readTestRepos({
    configPath = join(import.meta.dirname, '..', '..', '.not-committed', 'test-repos.json'),
}: PartialWithUndefined<{
    configPath: string;
}> = {}): Promise<TestRepos> {
    try {
        return assertWrapValidShape(JSON.parse(await readFile(configPath, 'utf8')), testReposShape);
    } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            return {};
        }
        throw error;
    }
}
