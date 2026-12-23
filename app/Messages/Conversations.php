<?php

namespace App\Messages;

use App\Models\Conversation;
use App\Models\Group;
use App\Models\Message;
use App\Models\User;
use App\Notifications\Messages\UnreadMessage;
use App\Settings\Settings;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;

/**
 * The only writer of conversations and messages. Callers authorise first with ConversationPolicy.
 * Every read starts from the person's own membership, so no role, admins included, gives access to other people's messages.
 */
final class Conversations
{
    public const MAX_LENGTH = 4096;

    public static function enabled(): bool
    {
        return (bool) Settings::get('messaging_enabled');
    }

    /** The private conversation of two people, or a person's own notes. Made on first use. */
    public static function between(User $a, User $b): Conversation
    {
        $self = $a->is($b);
        $key = $self ? "self:{$a->id}" : min($a->id, $b->id).':'.max($a->id, $b->id);

        return DB::transaction(function () use ($a, $b, $self, $key) {
            $conversation = Conversation::firstOrCreate(['pair_key' => $key], ['type' => $self ? 'self' : 'private']);

            if ($conversation->wasRecentlyCreated) {
                $conversation->members()->attach($self ? [$a->id => ['is_starred' => true]] : [$a->id, $b->id]);
            }

            return $conversation;
        });
    }

    /**
     * Makes this person's own notes and joins them to their groups with group messaging on, as far as the list lacks them.
     *
     * @param  Collection<int, Conversation>  $list
     * @return bool whether anything was made
     */
    private static function complete(Collection $list, User $user): bool
    {
        $groups = self::groups($user)->whereNotIn('id', $list->pluck('group_id'));

        if ($list->contains('type', 'self') && $groups->isEmpty()) {
            return false;
        }

        self::between($user, $user);
        $groups->each(fn (Group $group) => self::join(Conversation::firstOrCreate(['group_id' => $group->id], ['type' => 'group']), [$user->id]));

        return true;
    }

    /**
     * What was said before someone joined is not new to them.
     *
     * @param  iterable<int>  $userIds
     */
    private static function join(Conversation $conversation, iterable $userIds): void
    {
        $last = $conversation->messages()->max('id');

        DB::table('conversation_members')->insertOrIgnore(collect($userIds)->map(fn (int $id) => [
            'conversation_id' => $conversation->id, 'user_id' => $id, 'last_read_id' => $last, 'created_at' => now(), 'updated_at' => now(),
        ])->all());
    }

    /**
     * Everything this person can open. A private conversation shows once it has a message they still have.
     *
     * @return Builder<Conversation>
     */
    public static function of(User $user): Builder
    {
        return Conversation::query()
            ->select('conversations.*', 'mine.last_read_id', 'mine.cleared_id', 'mine.is_starred', 'mine.is_muted')
            ->join('conversation_members as mine', fn ($join) => $join
                ->on('mine.conversation_id', '=', 'conversations.id')->where('mine.user_id', $user->id))
            ->where(fn (Builder $open) => $open
                ->where('type', '!=', 'group')
                ->orWhereIn('group_id', self::groups($user)->pluck('id')));
    }

    /**
     * This person's groups with group messaging on. Someone whose enrolment is suspended or over keeps the group, not the talk.
     *
     * @return Collection<int, Group>
     */
    private static function groups(User $user): Collection
    {
        return $user->groups->where('messaging', true)->whereIn('course_id', $user->enrolments->filter->isCurrent()->pluck('course_id'));
    }

    /**
     * The list in the drawer, newest first, each with other (the person or group), last (message) and unread (count).
     *
     * @return Collection<int, Conversation>
     */
    public static function listFor(User $user): Collection
    {
        // PostgreSQL would put the ones without a message first.
        $query = self::of($user)->with(['members', 'group'])
            ->orderByRaw('conversations.last_message_at is null')->orderByDesc('last_message_at')->orderByDesc('conversations.id');
        $conversations = $query->get();

        if (self::complete($conversations, $user)) {
            $conversations = $query->get();
        }

        // Two queries for the whole list, however long it is.
        $last = Message::query()->whereIn('id', Message::query()->keptBy($user)
            ->reorder()->select(DB::raw('max(messages.id)'))->groupBy('messages.conversation_id'))
            ->with('sender:id,name')->get()->keyBy('conversation_id');
        $unread = self::unread($user);

        return $conversations
            ->each(function (Conversation $conversation) use ($user, $last, $unread) {
                $conversation->setAttribute('other', self::otherIn($conversation, $user));
                $conversation->setAttribute('last', $last->get($conversation->id));
                $conversation->setAttribute('unread', $unread[$conversation->id] ?? 0);
            })
            ->filter(fn (Conversation $conversation) => $conversation->type !== 'private' || $conversation->last !== null)
            ->values();
    }

    /** The other person, the group, or the person themselves for their own notes. */
    public static function otherIn(Conversation $conversation, User $user): User|Group|null
    {
        return match ($conversation->type) {
            'group' => $conversation->group,
            'self' => $user,
            default => $conversation->members->firstWhere('id', '!=', $user->id),
        };
    }

    /** @return array<int, int> number of unread messages, keyed by conversation id */
    public static function unread(User $user): array
    {
        return Message::query()->keptBy($user)
            ->whereIn('messages.conversation_id', self::of($user)->select('conversations.id'))
            ->where('messages.sender_id', '!=', $user->id)
            ->where(fn (Builder $new) => $new->whereNull('member.last_read_id')->orWhereColumn('messages.id', '>', 'member.last_read_id'))
            ->reorder()->select('messages.conversation_id', DB::raw('count(*) as total'))
            ->groupBy('messages.conversation_id')
            ->toBase()->pluck('total', 'conversation_id')->all();
    }

    /** For the badge: conversations with something new, without the muted ones. */
    public static function unreadCount(User $user): int
    {
        $unread = array_keys(self::unread($user));

        return $unread === [] ? 0 : self::of($user)->where('mine.is_muted', false)->whereIn('conversations.id', $unread)->count();
    }

    public static function send(Conversation $conversation, User $sender, string $body): Message
    {
        $message = DB::transaction(function () use ($conversation, $sender, $body) {
            // One at a time, so messages appear in the order of their ids and "read up to here" never skips one.
            Conversation::whereKey($conversation->id)->lockForUpdate()->first();

            // Members who have not opened the list yet still get the message and its badge.
            if ($conversation->type === 'group') {
                self::join($conversation, $conversation->group->members()->pluck('users.id'));
            }

            $message = $conversation->messages()->create(['sender_id' => $sender->id, 'body' => $body]);
            $conversation->forceFill(['last_message_at' => $message->created_at])->save();
            self::member($conversation, $sender, ['last_read_id' => $message->id]);

            return $message;
        });

        if ($conversation->type === 'private') {
            $conversation->members()->whereKeyNot($sender->id)->first()?->notify(new UnreadMessage($message));
        }

        return $message;
    }

    public static function markRead(Conversation $conversation, User $user): void
    {
        $last = $conversation->messages()->max('id');

        if ($last !== null) {
            DB::table('conversation_members')->where('conversation_id', $conversation->id)->where('user_id', $user->id)
                ->where(fn ($older) => $older->whereNull('last_read_id')->orWhere('last_read_id', '<', $last))
                ->update(['last_read_id' => $last]);
        }
    }

    public static function star(Conversation $conversation, User $user, bool $starred): void
    {
        self::member($conversation, $user, ['is_starred' => $starred]);
    }

    public static function mute(Conversation $conversation, User $user, bool $muted): void
    {
        self::member($conversation, $user, ['is_muted' => $muted]);
    }

    /**
     * Removes messages for this person only.
     *
     * @param  list<int>  $messageIds
     */
    public static function deleteMessages(Conversation $conversation, User $user, array $messageIds): void
    {
        DB::table('message_deletions')->insertOrIgnore($conversation->messages()->whereKey($messageIds)->pluck('id')
            ->map(fn (int $id) => ['message_id' => $id, 'user_id' => $user->id, 'created_at' => now(), 'updated_at' => now()])->all());
    }

    /** Empties the conversation for this person only. A new message brings it back without the old ones. */
    public static function clear(Conversation $conversation, User $user): void
    {
        self::member($conversation, $user, ['cleared_id' => $conversation->messages()->max('id'), 'is_starred' => $conversation->type === 'self']);
    }

    /** @param  array<string, mixed>  $values */
    private static function member(Conversation $conversation, User $user, array $values): void
    {
        DB::table('conversation_members')->where('conversation_id', $conversation->id)->where('user_id', $user->id)
            ->update([...$values, 'updated_at' => now()]);
    }
}
