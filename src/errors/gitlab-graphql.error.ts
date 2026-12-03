import {defineShape} from 'object-shape-tester';

/**
 * Shape definition for one entry of a GitLab GraphQL response's `errors` array.
 *
 * @category Internal
 */
export const gitlabGraphqlErrorEntryShape = defineShape({
    message: '',
});

/**
 * One entry of a GitLab GraphQL response's `errors` array.
 *
 * @category Internal
 */
export type GitlabGraphqlErrorEntry = typeof gitlabGraphqlErrorEntryShape.runtimeType;

/**
 * Thrown when a GitLab GraphQL response has errors. GitLab sends these with HTTP 200, so they never
 * become a `ForgeHttpError`.
 *
 * @category Error
 */
export class GitlabGraphqlError extends Error {
    public override readonly name = 'GitlabGraphqlError';
    public readonly errors: GitlabGraphqlErrorEntry[];

    constructor({errors}: Readonly<{errors: ReadonlyArray<Readonly<GitlabGraphqlErrorEntry>>}>) {
        super(
            [
                'GitLab GraphQL request failed:',
                ...errors.map((error) => error.message),
            ].join('\n'),
        );
        this.errors = [...errors];
    }
}
