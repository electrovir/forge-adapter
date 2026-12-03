// cspell:words thumbsdown thumbsup

import {assertWrap} from '@augment-vir/assert';
import {createUtcFullDate} from 'date-vir';
import {defineShape, nullableShape, optionalShape} from 'object-shape-tester';
import {type ForgeUser} from '../../data/forge-user.js';
import {type IssueComment} from '../../data/issue-comment.js';
import {type ReviewThreadWithAnyIncludes} from '../../data/item-include.js';
import {Reaction, type ReactionGroup, type ReactionUsersFields} from '../../data/reaction.js';
import {type PullRequestComment, type ReviewThread} from '../../data/review-thread.js';
import {groupReactions} from '../group-reactions.js';
import {gitlabUserShape, mapGitlabUser} from './gitlab-merge-request.js';

/**
 * A GitLab note position's `position_type`.
 *
 * @category Internal
 */
export enum GitlabPositionType {
    File = 'file',
    Text = 'text',
}

/**
 * Maps this package's {@link Reaction} to the GitLab emoji name that looks the same.
 *
 * @category Internal
 */
export const gitlabEmojiNames: Readonly<Record<Reaction, string>> = {
    [Reaction.ThumbsUp]: 'thumbsup',
    [Reaction.ThumbsDown]: 'thumbsdown',
    /** GitHub's laugh reaction is this emoji. GitLab's `laughing` is a different one. */
    [Reaction.Laugh]: 'smile',
    [Reaction.Hooray]: 'tada',
    [Reaction.Confused]: 'confused',
    [Reaction.Heart]: 'heart',
    [Reaction.Rocket]: 'rocket',
    [Reaction.Eyes]: 'eyes',
};

/**
 * Shape definition for a GitLab emoji reaction.
 *
 * @category Internal
 */
export const gitlabAwardEmojiShape = defineShape({
    id: 0,
    name: '',
    user: gitlabUserShape,
});

/**
 * Shape definition for a GitLab note: a comment on a merge request.
 *
 * @category Internal
 */
export const gitlabNoteShape = defineShape({
    id: 0,
    /** `DiffNote` or `DiscussionNote` for comments in a thread, `null` for plain comments. */
    type: nullableShape(''),
    body: '',
    author: gitlabUserShape,
    created_at: '',
    /** Events such as pushes and label changes, which GitLab shows as comments. */
    system: false,
    resolvable: false,
    /** Only set on resolvable notes. */
    resolved: optionalShape(false, {
        alsoUndefined: true,
    }),
    /** Only set on diff notes. */
    position: optionalShape(
        nullableShape({
            /** `file` for a comment on a whole file. */
            position_type: optionalShape('', {
                alsoUndefined: true,
            }),
            head_sha: '',
            old_path: nullableShape(''),
            new_path: nullableShape(''),
            new_line: nullableShape(0),
        }),
        {
            alsoUndefined: true,
        },
    ),
});

/**
 * Shape definition for a GitLab discussion: a thread of notes, or a single plain comment.
 *
 * @category Internal
 */
export const gitlabDiscussionShape = defineShape({
    id: '',
    individual_note: false,
    notes: [
        gitlabNoteShape,
    ],
});

/**
 * A GitLab note with its reactions, which GitLab's REST notes don't include.
 *
 * @category Internal
 */
export type GitlabNoteWithReactions = {
    note: Readonly<typeof gitlabNoteShape.runtimeType>;
    reactions: (ReactionGroup & ReactionUsersFields)[];
};

/**
 * A GitLab discussion whose notes have their reactions, without system notes.
 *
 * @category Internal
 */
export type GitlabDiscussionWithReactions = {
    id: string;
    notes: GitlabNoteWithReactions[];
};

/**
 * Whether a discussion is a review thread rather than a plain conversation comment.
 *
 * @category Internal
 */
export function isGitlabThread(discussion: Readonly<typeof gitlabDiscussionShape.runtimeType>) {
    const firstNote = discussion.notes[0];

    return !!firstNote && !firstNote.system && !!firstNote.type;
}

/**
 * The plain conversation comments among a merge request's discussions, oldest first.
 *
 * @category Internal
 */
export function filterGitlabComments(
    discussions: ReadonlyArray<Readonly<typeof gitlabDiscussionShape.runtimeType>>,
) {
    return discussions
        .filter((discussion) => discussion.individual_note && !isGitlabThread(discussion))
        .flatMap((discussion) => discussion.notes)
        .filter((note) => !note.system);
}

/**
 * Groups a note's reactions by kind, with the users who left each. Emoji outside {@link Reaction}
 * are left out.
 *
 * @category Internal
 */
export function mapGitlabReactions(
    awards: ReadonlyArray<
        Readonly<{
            name: string;
            user: Readonly<ForgeUser>;
        }>
    >,
    viewerUsername: string,
) {
    return groupReactions({
        reactions: awards.map((award) => {
            return {
                key: award.name,
                user: award.user,
            };
        }),
        reactionKeys: gitlabEmojiNames,
        viewerUsername,
    });
}

/**
 * Converts a GitLab note to an {@link IssueComment}. GitLab notes have no URL of their own, so it's
 * the merge request's page with the note's anchor.
 *
 * @category Internal
 */
export function mapGitlabNote({
    note,
    mergeRequestUrl,
}: Readonly<{
    note: Readonly<typeof gitlabNoteShape.runtimeType>;
    mergeRequestUrl: string;
}>) {
    return {
        id: String(note.id),
        author: mapGitlabUser(note.author),
        body: note.body,
        url: `${mergeRequestUrl}#note_${note.id}`,
        createdAt: createUtcFullDate(note.created_at),
    } satisfies IssueComment;
}

/**
 * Converts a GitLab note to a {@link PullRequestComment}.
 *
 * @category Internal
 */
export function mapGitlabThreadComment({
    note,
    reactions,
    mergeRequestUrl,
}: Readonly<
    GitlabNoteWithReactions & {
        mergeRequestUrl: string;
    }
>) {
    return {
        ...mapGitlabNote({
            note,
            mergeRequestUrl,
        }),
        reactions,
    } satisfies PullRequestComment;
}

/**
 * Converts GitLab discussions that {@link isGitlabThread} accepts to {@link ReviewThread}s. Threads
 * that aren't on the diff have an empty `path`.
 *
 * @category Internal
 */
export function mapGitlabReviewThreads({
    discussions,
    headSha,
    canResolve,
    mergeRequestUrl,
}: Readonly<{
    discussions: ReadonlyArray<Readonly<GitlabDiscussionWithReactions>>;
    /** The merge request's current head, which outdates comments left on older commits. */
    headSha: string;
    /** Whether the current user may resolve threads on this merge request. */
    canResolve: boolean;
    mergeRequestUrl: string;
}>) {
    return discussions.map((discussion): ReviewThreadWithAnyIncludes => {
        const firstNote = assertWrap.isDefined(discussion.notes[0]).note;

        return {
            id: discussion.id,
            path: firstNote.position?.new_path || firstNote.position?.old_path || '',
            line: firstNote.position?.new_line ?? undefined,
            isFileLevel: firstNote.position?.position_type === GitlabPositionType.File,
            isResolved: !!firstNote.resolved,
            isOutdated: !!firstNote.position && firstNote.position.head_sha !== headSha,
            canToggleResolved: firstNote.resolvable && canResolve,
            diffHunk: '',
            comments: discussion.notes.map((note) => {
                return mapGitlabThreadComment({
                    ...note,
                    mergeRequestUrl,
                });
            }),
        };
    });
}
