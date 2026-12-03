import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {extractWorkflowFileName} from './ci.js';

describe(extractWorkflowFileName.name, () => {
    it('drops the directories and the ref, or keeps a bare file name', () => {
        assert.deepEquals(
            [
                '.github/workflows/tests.yml@refs/heads/main',
                'example-owner/example-repo/.gitea/workflows/tests.yml@refs/tags/v1',
                'tests.yml@refs/heads/main',
                'tests.yml',
                '',
            ].map(extractWorkflowFileName),
            [
                'tests.yml',
                'tests.yml',
                'tests.yml',
                'tests.yml',
                '',
            ],
        );
    });
});
