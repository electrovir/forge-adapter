/**
 * Thrown when the forge refuses to approve a pull request, such as when the current user already
 * approved it, is its author on a project that forbids self-approval, or when its head moved past
 * the given `commitSha`.
 *
 * @category Error
 */
export class ApprovalRefusedError extends Error {
    public override readonly name = 'ApprovalRefusedError';
}
