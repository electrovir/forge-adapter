import {type ForgeCapability} from '../data/forge-capability.js';
import {type ForgeType} from '../data/forge-type.js';

/**
 * Thrown when calling a method that the forge doesn't support. Check `GitForge.getCapabilities()`
 * first to avoid it.
 *
 * @category Error
 */
export class UnsupportedForgeOperationError extends Error {
    public override readonly name = 'UnsupportedForgeOperationError';
    public readonly forgeType: ForgeType;
    public readonly capability: ForgeCapability;

    constructor({
        forgeType,
        capability,
    }: Readonly<{
        forgeType: ForgeType;
        capability: ForgeCapability;
    }>) {
        super(`Forge type '${forgeType}' does not support '${capability}'.`);
        this.forgeType = forgeType;
        this.capability = capability;
    }
}
