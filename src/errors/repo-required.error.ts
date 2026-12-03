import {type ForgeType} from '../data/forge-type.js';

/**
 * Thrown when a forge created without a `repo` is asked for something that belongs to a repo. Get a
 * forge for the repo with `GitForge.forRepo` first.
 *
 * @category Error
 */
export class RepoRequiredError extends Error {
    public override readonly name = 'RepoRequiredError';
    public readonly forgeType: ForgeType;
    public readonly host: string;

    constructor({
        forgeType,
        host,
    }: Readonly<{
        forgeType: ForgeType;
        host: string;
    }>) {
        super(
            `This ${forgeType} forge for '${host}' has no repo. Call forRepo(repo) on it, or pass a repo to createForge.`,
        );
        this.forgeType = forgeType;
        this.host = host;
    }
}
