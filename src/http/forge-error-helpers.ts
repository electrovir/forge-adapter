import {HttpStatus} from '@augment-vir/common';
import {checkValidShape, defineShape} from 'object-shape-tester';
import {ForgeHttpError} from '../errors/forge-http.error.js';
import {MergeBlockedError} from '../errors/merge-blocked.error.js';

const errorMessageShape = defineShape({
    message: '',
});

/**
 * Whether `error` is a {@link ForgeHttpError} with the given status.
 *
 * @category Internal
 */
export function hasHttpStatus(error: unknown, status: HttpStatus): error is ForgeHttpError {
    return error instanceof ForgeHttpError && error.status === status;
}

/**
 * Whether `error` is a {@link ForgeHttpError} for a 404.
 *
 * @category Internal
 */
export function isNotFound(error: unknown) {
    return hasHttpStatus(error, HttpStatus.NotFound);
}

/**
 * Awaits `promise`, resolving to `undefined` instead of rejecting when it fails with a 404.
 *
 * @category Internal
 */
export async function undefinedIfNotFound<Value>(promise: Promise<Value>) {
    try {
        return await promise;
    } catch (error) {
        if (isNotFound(error)) {
            return undefined;
        }
        throw error;
    }
}

/**
 * The `message` that GitHub, Gitea, Forgejo, and GitLab all put in a JSON error body. `undefined`
 * when the body has none or it's empty.
 *
 * @category Internal
 */
export function readErrorMessage(responseBody: unknown) {
    return (checkValidShape(responseBody, errorMessageShape) && responseBody.message) || undefined;
}

/**
 * Creates the {@link MergeBlockedError} for a refused merge, with the forge's own message when its
 * response body has one, since that names the actual rule that blocked it.
 *
 * @category Internal
 */
export function createMergeBlockedError({
    pullRequestNumber,
    reason,
    responseBody,
}: Readonly<{
    pullRequestNumber: number;
    /** Used when the forge sent no message. Completes "Pull request #5 wasn't merged: ". */
    reason: string;
    responseBody: unknown;
}>) {
    return new MergeBlockedError(
        readErrorMessage(responseBody) ||
            `Pull request #${pullRequestNumber} wasn't merged: ${reason}.`,
    );
}
