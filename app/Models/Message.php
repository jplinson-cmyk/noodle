<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Facades\DB;

/** Plain text, never rendered as HTML or Markdown. */
#[Unguarded]
class Message extends Model
{
    /** @return BelongsTo<Conversation, $this> */
    public function conversation(): BelongsTo
    {
        return $this->belongsTo(Conversation::class);
    }

    /** @return BelongsTo<User, $this> */
    public function sender(): BelongsTo
    {
        return $this->belongsTo(User::class, 'sender_id');
    }

    /**
     * What this member still has: not deleted by them, and newer than the moment they deleted the conversation.
     * It joins their membership, so for anyone who is not a member the answer is always empty.
     *
     * @param  Builder<self>  $query
     */
    public function scopeKeptBy(Builder $query, User $user): void
    {
        $query->select('messages.*')
            ->join('conversation_members as member', fn ($join) => $join
                ->on('member.conversation_id', '=', 'messages.conversation_id')
                ->where('member.user_id', $user->id))
            ->where(fn (Builder $newer) => $newer->whereNull('member.cleared_id')->orWhereColumn('messages.id', '>', 'member.cleared_id'))
            ->whereNotIn('messages.id', DB::table('message_deletions')->where('user_id', $user->id)->select('message_id'));
    }
}
