import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {ForgeCapability} from '../data/forge-capability.js';
import {ForgeType} from '../data/forge-type.js';
import {UnsupportedForgeOperationError} from './unsupported-forge-operation.error.js';

describe(UnsupportedForgeOperationError.name, () => {
    it('names the forge and the capability', () => {
        const error = new UnsupportedForgeOperationError({
            forgeType: ForgeType.Gitea,
            capability: ForgeCapability.AddPendingReviewComments,
        });

        assert.deepEquals(
            {
                message: error.message,
                forgeType: error.forgeType,
                capability: error.capability,
            },
            {
                message: "Forge type 'gitea' does not support 'add-pending-review-comments'.",
                forgeType: ForgeType.Gitea,
                capability: ForgeCapability.AddPendingReviewComments,
            },
        );
    });
});
