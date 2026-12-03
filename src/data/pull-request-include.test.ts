import {assert} from '@augment-vir/assert';
import {type PartialWithUndefined} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {AuthorRole} from './author-role.js';
import {type CheckSummary} from './check-summary.js';
import {
    PullRequestInclude,
    selectIncludedFields,
    type FullPullRequest,
    type fullPullRequestShape,
    type IncludedPullRequest,
    type PullRequestIncludeSelection,
} from './pull-request-include.js';
import {pullRequestShape, type PullRequest} from './pull-request.js';

describe('IncludedPullRequest', () => {
    it('adds only the selected fields', () => {
        assert
            .tsType<
                IncludedPullRequest<{
                    [PullRequestInclude.Checks]: true;
                }>
            >()
            .equals<
                PullRequest & {
                    checkSummary: CheckSummary;
                }
            >();
        assert
            .tsType<
                IncludedPullRequest<{
                    [PullRequestInclude.Checks]: true;
                    [PullRequestInclude.Threads]: undefined;
                }>
            >()
            .equals<
                PullRequest & {
                    checkSummary: CheckSummary;
                }
            >();
    });
    it('adds nothing for an empty or unknown selection', () => {
        assert
            .tsType<
                IncludedPullRequest<{
                    [PullRequestInclude.Checks]?: undefined;
                }>
            >()
            .equals<PullRequest>();
        assert.tsType<IncludedPullRequest<PullRequestIncludeSelection>>().equals<PullRequest>();
    });
    it('matches the full shape when everything is selected', () => {
        assert.tsType<FullPullRequest>().matches<typeof fullPullRequestShape.runtimeType>();
        assert.tsType<typeof fullPullRequestShape.runtimeType>().matches<FullPullRequest>();
    });
    it('leaves authorRole out of the full pull request but adds it when selected', () => {
        assert.tsType<FullPullRequest>().notMatches<{authorRole: AuthorRole | undefined}>();
        assert
            .tsType<
                IncludedPullRequest<{
                    [PullRequestInclude.AuthorRoles]: true;
                }>
            >()
            .equals<
                PullRequest & {
                    authorRole?: AuthorRole | undefined;
                }
            >();
    });
    it('types the selection param', () => {
        assert
            .tsType<PullRequestIncludeSelection>()
            .equals<PartialWithUndefined<Record<PullRequestInclude, true>>>();
    });
});

describe(selectIncludedFields.name, () => {
    const threadCounts = {
        resolved: 1,
        total: 2,
    };
    const pullRequest = {
        ...pullRequestShape.default,
        threadCounts,
        commitCount: 3,
        diffStats: undefined,
    };

    it('keeps selected fields and removes the rest', () => {
        assert.deepEquals(
            selectIncludedFields({
                pullRequest,
                selection: {
                    [PullRequestInclude.Threads]: true,
                },
            }),
            {
                ...pullRequestShape.default,
                threadCounts,
            },
        );
    });
    it('removes authorRole unless selected', () => {
        const withRole = {
            ...pullRequest,
            authorRole: AuthorRole.Owner,
        };

        assert.deepEquals(
            selectIncludedFields({
                pullRequest: withRole,
                selection: {
                    [PullRequestInclude.AuthorRoles]: true,
                },
            }),
            {
                ...pullRequestShape.default,
                authorRole: AuthorRole.Owner,
            },
        );
        assert.deepEquals(
            selectIncludedFields({
                pullRequest: withRole,
                selection: undefined,
            }),
            pullRequestShape.default,
        );
    });
    it('removes every include field without a selection', () => {
        assert.deepEquals(
            selectIncludedFields({
                pullRequest,
                selection: undefined,
            }),
            pullRequestShape.default,
        );
    });
});
