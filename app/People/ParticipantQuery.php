<?php

namespace App\People;

use App\Enums\CourseRole;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** The filters of the participants page. */
final class ParticipantQuery
{
    /** Days without a visit, for "Inactive for". */
    public const PERIODS = [1, 2, 3, 7, 14, 30, 90, 180, 365];

    /**
     * Everyone listed in the course who matches.
     *
     * @param  array<string, string>  $filters  search, status, method, group, role, inactive: empty ones are ignored
     * @param  string  $match  all or any of the filters
     * @param  bool  $seesDetails  false keeps email addresses out of the search, or a student could guess them
     * @return Builder<Enrolment>
     */
    public static function for(Course $course, array $filters, string $match = 'all', string $first = '', string $last = '', bool $seesDetails = true): Builder
    {
        $filters = array_filter($filters, fn (string $value) => $value !== '');
        $join = $match === 'any' ? 'orWhere' : 'where';

        return Enrolment::query()->where('course_id', $course->id)->whereNull('ended_at')
            ->when($filters, fn (Builder $query) => $query->where(function (Builder $all) use ($course, $filters, $join, $seesDetails) {
                foreach ($filters as $name => $value) {
                    $all->{$join}(fn (Builder $one) => self::apply($one, $course, $name, $value, $seesDetails));
                }
            }))
            ->when($first !== '' || $last !== '', fn (Builder $query) => $query->whereIn('user_id', self::byInitials($course, $first, $last)));
    }

    private static function apply(Builder $query, Course $course, string $name, string $value, bool $seesDetails): void
    {
        match ($name) {
            'search' => $query->whereIn('user_id', self::byKeyword($value, $seesDetails)),
            'role' => $query->where('role', CourseRole::tryFrom($value)),
            'method' => $query->where('method', $value),
            'status' => match ($value) {
                'active' => $query->active(),
                'suspended' => $query->where('status', 'suspended'),
                default => $query->where('status', 'active')->whereNotIn('id', Enrolment::query()->active()->where('course_id', $course->id)->select('id')),
            },
            'group' => $value === 'none'
                ? $query->whereNotIn('user_id', self::members($course))
                : $query->whereIn('user_id', self::members($course)->where('group_id', (int) $value)),
            'inactive' => $query->where(fn (Builder $seen) => $seen->whereNull('last_accessed_at')->orWhere('last_accessed_at', '<', now()->subDays((int) $value))),
        };
    }

    /** % stands for any characters and _ for one; a backslash in front makes them ordinary. Words may come in any order. */
    private static function byKeyword(string $text, bool $seesDetails): Builder
    {
        $words = preg_split('/\s+/u', Str::limit(trim($text), 200, ''), -1, PREG_SPLIT_NO_EMPTY);
        $like = fn (Builder $query, string $column, string $word, string $boolean = 'and') => $query->whereRaw(
            // The backslash is bound: written in the query, PDO takes it and its quote for text that goes on, and loses the next question mark.
            "lower({$column}) like ? escape ?", ['%'.Str::lower(str_ends_with($word, '\\') ? $word.'\\' : $word).'%', '\\'], $boolean,
        );

        return User::query()->select('id')->where(function (Builder $all) use ($words, $like, $seesDetails) {
            foreach ($words as $word) {
                $all->where(function (Builder $either) use ($word, $like, $seesDetails) {
                    $like($either, 'name', $word);
                    $seesDetails && $like($either, 'email', $word, 'or');
                });
            }
        });
    }

    /**
     * shortcut: reads the names of the whole course, because no database shares a way to find the last word; store a
     * sort name when courses pass a few thousand people.
     *
     * @return Collection<int, int>
     */
    public static function byInitials(Course $course, string $first, string $last): Collection
    {
        $initial = fn (string $word) => Str::upper(Str::substr(Str::ascii($word), 0, 1));

        return User::query()->whereIn('id', Enrolment::where('course_id', $course->id)->whereNull('ended_at')->select('user_id'))
            ->pluck('name', 'id')
            ->filter(fn (string $name) => ($first === '' || $initial(trim($name)) === $first)
                && ($last === '' || $initial(Str::afterLast(trim($name), ' ')) === $last))
            ->keys();
    }

    private static function members(Course $course): \Illuminate\Database\Query\Builder
    {
        return DB::table('group_members')->whereIn('group_id', DB::table('groups')->where('course_id', $course->id)->select('id'))->select('user_id');
    }
}
