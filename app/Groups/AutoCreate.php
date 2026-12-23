<?php

namespace App\Groups;

use App\Models\Course;
use App\Models\Group;
use App\Models\Grouping;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Random\Engine\Mt19937;
use Random\Randomizer;

/** Splits the people of a course into new groups. */
final class AutoCreate
{
    /** A last group with less than this share of the wanted size is spread over the others. */
    private const SMALL = 0.7;

    /**
     * What would be made. The same seed always gives the same groups, so the preview is what gets created.
     *
     * @param  array{scheme: string, by: string, count: int, role: string, order: string, prevent_small: bool, skip_grouped: bool}  $options
     * @return list<array{name: string, people: list<array{id: int, name: string}>}>
     */
    public static function plan(Course $course, array $options, int $seed): array
    {
        $people = User::query()
            ->whereIn('id', $course->enrolments()->active()
                ->when($options['role'] !== '', fn ($query) => $query->where('role', $options['role']))->select('user_id'))
            ->when($options['skip_grouped'], fn ($query) => $query->whereNotIn('id', DB::table('group_members')
                ->whereIn('group_id', Group::where('course_id', $course->id)->select('id'))->select('user_id')))
            ->orderBy('id')->get(['id', 'name'])
            ->map(fn (User $user) => ['id' => $user->id, 'name' => $user->name]);

        $people = match ($options['order']) {
            'last_name' => $people->sortBy(fn (array $person) => Str::lower(Str::afterLast($person['name'], ' ').' '.$person['name']))->values(),
            'first_name' => $people->sortBy(fn (array $person) => Str::lower($person['name']))->values(),
            default => collect((new Randomizer(new Mt19937($seed)))->shuffleArray($people->all())),
        };

        return array_map(
            fn (array $members, int $index) => ['name' => self::name($options['scheme'], $index), 'people' => $members],
            $sizes = self::split($people->all(), $options),
            array_keys($sizes),
        );
    }

    /** @param  list<array{name: string, people: list<array{id: int, name: string}>}>  $plan */
    public static function create(Course $course, array $plan, ?Grouping $grouping): void
    {
        DB::transaction(function () use ($course, $plan, $grouping) {
            foreach ($plan as $part) {
                $group = Groups::create($course, ['name' => $part['name']]);
                Groups::add($group, array_column($part['people'], 'id'));
                $grouping?->groups()->attach($group);
            }
        });
    }

    /** "Group @" gives A, B ... Z, AA. "Group #" gives 1, 2, 3. */
    public static function name(string $scheme, int $index): string
    {
        for ($letters = '', $n = $index + 1; $n > 0; $n = intdiv($n - 1, 26)) {
            $letters = chr(65 + ($n - 1) % 26).$letters;
        }

        return strtr($scheme, ['@' => $letters, '#' => (string) ($index + 1)]);
    }

    /** @return list<list<array{id: int, name: string}>> */
    private static function split(array $people, array $options): array
    {
        $size = $options['count'];

        if ($options['by'] === 'groups') {
            $number = $size;
        } else {
            $number = (int) ceil(count($people) / $size);
            $last = count($people) % $size;

            // Everyone in full groups except the last, unless that one would be too small to work.
            if (! ($options['prevent_small'] && $number > 1 && $last > 0 && $last < $size * self::SMALL)) {
                return array_chunk($people, $size);
            }

            $number--;
        }

        // Sizes differ by one person at most.
        $groups = array_fill(0, $number, []);
        $start = 0;

        foreach ($groups as $index => $_) {
            $length = intdiv(count($people), $number) + ($index < count($people) % $number ? 1 : 0);
            $groups[$index] = array_slice($people, $start, $length);
            $start += $length;
        }

        return $groups;
    }
}
