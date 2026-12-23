<?php

namespace App\Messages;

use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Enrolment;
use App\Models\User;
use App\Notifications\Messages\ContactRequested;
use App\Settings\Settings;
use App\Support\Preferences;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Query\Builder as Query;
use Illuminate\Support\Facades\DB;

/** Who may write to whom: contacts, requests and blocks. The only writer of contacts and blocked_users. */
final class People
{
    /** What the preference message_privacy can hold. */
    public const PRIVACY = ['contacts', 'courses'];

    /**
     * Staff can always reach the people they teach, and site staff everyone, so a block or a privacy choice
     * never cuts a student off from their teacher. Everyone else needs no block and either a contact or a shared course.
     */
    public static function mayWrite(User $from, User $to): bool
    {
        if ($to->suspended_at !== null || $to->erased_at !== null) {
            return false;
        }

        if ($from->is($to) || $from->managesSite() || self::teaches($from, $to)) {
            return true;
        }

        return ! self::hasBlocked($to, $from) && ! self::needsContact($from, $to);
    }

    /** Whether only a contact may write. A block does not count, so asking tells nobody that they are blocked. */
    public static function needsContact(User $from, User $to): bool
    {
        return ! self::areContacts($from, $to)
            && ! (Preferences::get($to, 'message_privacy', 'courses') === 'courses' && self::shareCourse($from, $to));
    }

    /**
     * The people this person can find by name: contacts and the people they may know about in their courses. Never the whole site.
     *
     * @return Builder<User>
     */
    public static function findable(User $user): Builder
    {
        $courses = $user->enrolments
            ->filter(fn (Enrolment $enrolment) => $enrolment->isCurrent() && $enrolment->course?->is_published
                && ($enrolment->role !== CourseRole::Student || Settings::get('students_see_participants')))
            ->pluck('course');

        return User::query()
            ->whereKeyNot($user->id)->whereNull('suspended_at')->whereNull('erased_at')
            ->when(! $user->managesSite(), fn (Builder $query) => $query->where(fn (Builder $either) => $either
                ->whereIn('id', Groups::known($user, $courses)->select('user_id'))
                ->orWhereIn('id', self::contactIds($user))))
            ->orderBy('name')->orderBy('id');
    }

    /** Whether this person already knows that the other one is here. Pages answer 404 when not, so names cannot be collected by id. */
    public static function knows(User $user, User $other): bool
    {
        return $user->is($other)
            || self::findable($user)->whereKey($other->id)->exists()
            || self::relation($user, $other) !== 'none'
            || self::hasBlocked($user, $other)
            || Conversations::of($user)->where('type', 'private')
                ->whereHas('members', fn (Builder $members) => $members->whereKey($other->id))
                ->whereHas('messages')->exists();
    }

    /** @return Builder<User> */
    public static function contacts(User $user): Builder
    {
        return User::query()->whereIn('id', self::contactIds($user))->orderBy('name')->orderBy('id');
    }

    /** @return Builder<User> people waiting for this person's answer */
    public static function requests(User $user): Builder
    {
        return User::query()
            ->whereIn('id', DB::table('contacts')->where('contact_id', $user->id)->whereNull('accepted_at')->select('user_id'))
            ->whereNotIn('id', DB::table('blocked_users')->where('user_id', $user->id)->select('blocked_id'))
            ->whereNull('suspended_at')->orderBy('name')->orderBy('id');
    }

    /** @return Builder<User> */
    public static function blocked(User $user): Builder
    {
        return User::query()->whereIn('id', DB::table('blocked_users')->where('user_id', $user->id)->select('blocked_id'))->orderBy('name')->orderBy('id');
    }

    public static function areContacts(User $a, User $b): bool
    {
        return self::between($a, $b)->whereNotNull('accepted_at')->exists();
    }

    /** none, contact, sent (waiting for them) or received (waiting for this person). */
    public static function relation(User $user, User $other): string
    {
        // There are two rows when both asked at the same moment. PostgreSQL would put the one still waiting first.
        $row = self::between($user, $other)->orderByRaw('accepted_at is null')->first();

        return match (true) {
            $row === null => 'none',
            $row->accepted_at !== null => 'contact',
            $row->user_id === $user->id => 'sent',
            default => 'received',
        };
    }

    /** Asking someone who already asked you makes you contacts at once. Someone who blocked you is not told, and nothing says so. */
    public static function request(User $from, User $to): void
    {
        $relation = self::relation($from, $to);

        if ($relation === 'received') {
            self::accept($from, $to);
        }

        if ($relation !== 'none' || $from->is($to)) {
            return;
        }

        $new = DB::table('contacts')->insertOrIgnore(['user_id' => $from->id, 'contact_id' => $to->id, 'created_at' => now(), 'updated_at' => now()]);

        if ($new && ! self::hasBlocked($to, $from)) {
            $to->notify(new ContactRequested($from));
        }
    }

    public static function accept(User $user, User $from): void
    {
        DB::table('contacts')->where('user_id', $from->id)->where('contact_id', $user->id)->whereNull('accepted_at')
            ->update(['accepted_at' => now(), 'updated_at' => now()]);
    }

    /** Declines a request, takes one back or removes a contact. The other person is not told. */
    public static function removeContact(User $user, User $other): void
    {
        self::between($user, $other)->delete();
    }

    public static function block(User $user, User $other): void
    {
        abort_if($user->is($other), 422);

        DB::transaction(function () use ($user, $other) {
            DB::table('blocked_users')->insertOrIgnore(['user_id' => $user->id, 'blocked_id' => $other->id, 'created_at' => now(), 'updated_at' => now()]);
            self::removeContact($user, $other);
        });
    }

    public static function unblock(User $user, User $other): void
    {
        DB::table('blocked_users')->where('user_id', $user->id)->where('blocked_id', $other->id)->delete();
    }

    public static function hasBlocked(User $user, User $other): bool
    {
        return DB::table('blocked_users')->where('user_id', $user->id)->where('blocked_id', $other->id)->exists();
    }

    private static function teaches(User $from, User $to): bool
    {
        $courses = $from->enrolments
            ->filter(fn (Enrolment $enrolment) => $enrolment->isCurrent() && $enrolment->role !== CourseRole::Student)->pluck('course_id');

        return $courses->isNotEmpty() && Enrolment::query()->active()->where('user_id', $to->id)->whereIn('course_id', $courses)->exists();
    }

    private static function shareCourse(User $a, User $b): bool
    {
        $courses = $a->enrolments->filter->isCurrent()->pluck('course_id');

        return Enrolment::query()->active()->where('user_id', $b->id)->whereIn('course_id', $courses)
            ->whereHas('course', fn ($course) => $course->where('is_published', true))->exists();
    }

    /** Contacts are one pair, whoever asked. */
    private static function between(User $a, User $b): Query
    {
        return DB::table('contacts')->where(fn (Query $either) => $either
            ->where(fn (Query $q) => $q->where('user_id', $a->id)->where('contact_id', $b->id))
            ->orWhere(fn (Query $q) => $q->where('user_id', $b->id)->where('contact_id', $a->id)));
    }

    private static function contactIds(User $user): Query
    {
        return DB::table('contacts')->where('user_id', $user->id)->whereNotNull('accepted_at')->select('contact_id')
            ->union(DB::table('contacts')->where('contact_id', $user->id)->whereNotNull('accepted_at')->select('user_id'));
    }
}
