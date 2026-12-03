/**
 * Thrown when the forge refuses to merge a pull request, such as for failing required checks,
 * missing approvals, a merge conflict, or a head that moved past `expectedHeadSha`.
 *
 * @category Error
 */
export class MergeBlockedError extends Error {
    public override readonly name = 'MergeBlockedError';
}
