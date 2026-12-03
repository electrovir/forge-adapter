import {defineShape, optionalShape, unionShape} from 'object-shape-tester';

/**
 * Shape definition for one entry of a GitHub GraphQL response's `errors` array.
 *
 * @category Internal
 */
export const githubGraphqlErrorEntryShape = defineShape({
    message: '',
    /** Such as `NOT_FOUND` or `FORBIDDEN`. Query syntax errors have no type. */
    type: optionalShape('', {
        alsoUndefined: true,
    }),
    path: optionalShape(
        [
            unionShape('', 0),
        ],
        {
            alsoUndefined: true,
        },
    ),
});

/**
 * One entry of a GitHub GraphQL response's `errors` array.
 *
 * @category Internal
 */
export type GithubGraphqlErrorEntry = typeof githubGraphqlErrorEntryShape.runtimeType;

/**
 * Thrown when a GitHub GraphQL response has errors. GitHub sends these with HTTP 200, so they never
 * become a `ForgeHttpError`.
 *
 * @category Error
 */
export class GithubGraphqlError extends Error {
    public override readonly name = 'GithubGraphqlError';
    public readonly errors: GithubGraphqlErrorEntry[];

    constructor({errors}: Readonly<{errors: ReadonlyArray<Readonly<GithubGraphqlErrorEntry>>}>) {
        super(
            [
                'GitHub GraphQL request failed:',
                ...errors.map((error) => error.message),
            ].join('\n'),
        );
        this.errors = [...errors];
    }
}
