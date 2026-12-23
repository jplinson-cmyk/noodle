<?php

namespace App\People;

use App\Audit\Audit;
use App\Courses\EnrolmentKey;
use App\Courses\Enrolments;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\EnrolmentMethod;
use App\Models\Group;
use App\Models\User;
use App\Notifications\People\EnrolmentEnding;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;

/**
 * The ways into a course, and the only writer of enrolment_methods. Callers authorise first.
 *
 * Every course has one manual, one guest and one self enrolment row. Whether self enrolment takes new
 * people, and its key, stay on the course (self_enrolment, enrolment_key); the rest is in the row.
 */
final class EnrolmentMethods
{
    public const TYPES = [
        'manual' => 'Manual enrolments',
        'guest' => 'Guest access',
        'self' => 'Self enrolment',
        'cohort' => 'Cohort sync',
    ];

    public const SELF_DEFAULTS = [
        'keyless' => false,       // the teacher chose to let people in without a key
        'group_keys' => false,
        'duration_days' => null,
        'notify' => 'no',         // no, teachers or both
        'notify_days' => 1,
        'opens_at' => null,       // UTC text
        'closes_at' => null,
        'max_people' => 0,
        'welcome' => true,
        'welcome_text' => null,
    ];

    /** @return Collection<int, EnrolmentMethod> */
    public static function all(Course $course): Collection
    {
        $missing = array_diff(['manual', 'guest', 'self'], $course->enrolmentMethods()->pluck('type')->all());

        foreach ($missing as $type) {
            $course->enrolmentMethods()->create([
                'type' => $type,
                'enabled' => $type === 'manual' || ($type === 'self' && $course->self_enrolment),
                'position' => (int) array_search($type, ['manual', 'guest', 'self'], true),
            ]);
        }

        return $course->enrolmentMethods()->get();
    }

    public static function name(EnrolmentMethod $method): string
    {
        return $method->name ?: __(self::TYPES[$method->type]).($method->type === 'self' ? ' ('.__('Student').')' : '');
    }

    /**
     * keyless counts only while the course has no key, wherever that key was made.
     *
     * @return array<string, mixed>
     */
    public static function selfSettings(Course $course): array
    {
        $settings = array_replace(self::SELF_DEFAULTS, $course->enrolmentMethods->firstWhere('type', 'self')->settings ?? []);

        return ['keyless' => $settings['keyless'] && blank($course->enrolment_key)] + $settings;
    }

    /** Why nobody can join by themselves now: off, early, late or full. Null means open. */
    public static function selfClosedBecause(Course $course): ?string
    {
        $method = $course->enrolmentMethods->firstWhere('type', 'self');
        $settings = self::selfSettings($course);

        return match (true) {
            ! $course->self_enrolment, $method?->enabled === false => 'off',
            blank($course->enrolment_key) && ! $settings['keyless'] => 'off',
            $settings['opens_at'] !== null && now()->lt($settings['opens_at']) => 'early',
            $settings['closes_at'] !== null && now()->gte($settings['closes_at']) => 'late',
            $settings['max_people'] > 0 && $course->enrolments()->whereNull('ended_at')->where('method', 'self')->count() >= $settings['max_people'] => 'full',
            default => null,
        };
    }

    /** The key of the course, the key of one of its groups when that is on, or no key at all when the teacher chose that. */
    public static function accepts(Course $course, #[\SensitiveParameter] ?string $key): bool
    {
        return (filled($course->enrolment_key)
            ? hash_equals((string) $course->enrolment_key, (string) $key)
            : self::selfSettings($course)['keyless']) || self::groupFor($course, $key) !== null;
    }

    /** The group whose key this is. */
    public static function groupFor(Course $course, #[\SensitiveParameter] ?string $key): ?Group
    {
        return filled($key) && self::selfSettings($course)['group_keys']
            ? $course->groups()->whereNotNull('enrolment_key')->get()->first(fn (Group $group) => hash_equals((string) $group->enrolment_key, $key))
            : null;
    }

    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $course  columns of the course that belong to this method
     */
    public static function save(EnrolmentMethod $method, ?string $name, bool $enabled, array $settings, array $course = []): void
    {
        DB::transaction(function () use ($method, $name, $enabled, $settings, $course) {
            $method->update(['name' => $name, 'enabled' => $enabled, 'settings' => $settings]);
            $course && $method->course->update($course);
            self::spread($method);
        });

        // Keys and passwords are secrets: record that the method changed, never how.
        Audit::log('enrolment_method.updated', $method, $method->course, ['type' => $method->type, 'enabled' => $enabled]);
    }

    /** People keep their enrolment when their method is off, but it gives no access. */
    public static function enable(EnrolmentMethod $method, bool $enabled): void
    {
        $method->update(['enabled' => $enabled]);
        self::spread($method);

        // Switching self enrolment on is an offer to join; without a key it would let nobody in.
        if ($method->type === 'self') {
            $course = $method->course;
            $course->update(['self_enrolment' => $enabled]
                + ($enabled && blank($course->enrolment_key) && ! self::selfSettings($course)['keyless'] ? ['enrolment_key' => EnrolmentKey::generate()] : []));
        }

        Audit::log('enrolment_method.updated', $method, $method->course, ['type' => $method->type, 'enabled' => $enabled]);
    }

    public static function move(EnrolmentMethod $method, int $step): void
    {
        $order = $method->course->enrolmentMethods()->pluck('id')->all();
        $from = array_search($method->id, $order, true);
        $to = $from + ($step <=> 0);

        if (! isset($order[$to])) {
            return;
        }

        [$order[$from], $order[$to]] = [$order[$to], $order[$from]];

        foreach ($order as $position => $id) {
            EnrolmentMethod::whereKey($id)->update(['position' => $position]);
        }
    }

    /** Turning self enrolment on in the course settings turns the method on too, unless that would let teachers back in: see hasTeachers(). */
    public static function followCourse(Course $course): void
    {
        if ($course->wasChanged('self_enrolment') && $course->self_enrolment
            && ($method = $course->enrolmentMethods()->where('type', 'self')->where('enabled', false)->first())
            && (Auth::guest() || Auth::user()->managesSite() || ! self::hasTeachers($method))) {
            $method->update(['enabled' => true]);
            self::spread($method);
        }
    }

    /** @param  array{cohort_id: int, role: string, group_id: ?int}  $settings */
    public static function addCohort(Course $course, ?string $name, array $settings): EnrolmentMethod
    {
        $method = $course->enrolmentMethods()->create([
            'type' => 'cohort', 'name' => $name, 'settings' => $settings, 'position' => 1 + $course->enrolmentMethods()->max('position'),
        ]);
        Audit::log('enrolment_method.created', $method, $course, ['type' => 'cohort']);
        self::syncCohorts($method);

        return $method;
    }

    /** Only cohort methods can go: every course keeps the other three. The people it brought in leave the course. */
    public static function deleteCohort(EnrolmentMethod $method): void
    {
        DB::transaction(function () use ($method) {
            $method->enrolments()->whereNull('ended_at')->with('user', 'course')->get()->each(Enrolments::end(...));
            $method->enrolments()->update(['method_id' => null]);
            $method->delete();
        });

        Audit::log('enrolment_method.deleted', null, $method->course, ['type' => 'cohort']);
    }

    /** Cohort members get in. Someone who leaves the cohort is suspended, and is back when they return to it. */
    public static function syncCohorts(?EnrolmentMethod $only = null): void
    {
        EnrolmentMethod::where('type', 'cohort')->where('enabled', true)->when($only, fn ($query) => $query->whereKey($only->id))
            ->with('course')->get()->each(function (EnrolmentMethod $method): void {
                $course = $method->course;

                if ($course === null) {
                    return;
                }

                $members = DB::table('cohort_members')->where('cohort_id', $method->settings['cohort_id'])->select('user_id');
                $group = $course->groups()->find($method->settings['group_id']);

                User::whereIn('id', $members)->whereNull('suspended_at')->whereNull('erased_at')
                    ->whereNotIn('id', $course->enrolments()->whereNull('ended_at')->select('user_id'))
                    ->get()->each(function (User $user) use ($course, $method, $group): void {
                        Enrolments::add($course, $user, CourseRole::from($method->settings['role']), ['method' => 'cohort', 'method_id' => $method->id]);
                        $group && Groups::add($group, [$user->id]);
                    });

                $mine = fn (string $status) => $method->enrolments()->whereNull('ended_at')->where('status', $status)->with('user', 'course');
                $mine('active')->whereNotIn('user_id', $members)->get()->each(fn (Enrolment $enrolment) => Enrolments::edit($enrolment, 'suspended', null, null));
                $mine('suspended')->whereIn('user_id', $members)->get()->each(fn (Enrolment $enrolment) => Enrolments::edit($enrolment, 'active', null, null));
            });
    }

    /** Tell teachers, and the person if asked, that an enrolment made with a key runs out soon. */
    public static function warnAboutEndings(): void
    {
        EnrolmentMethod::where('type', 'self')->where('enabled', true)->with('course')->each(function (EnrolmentMethod $method): void {
            $settings = array_replace(self::SELF_DEFAULTS, $method->settings ?? []);

            if ($settings['notify'] === 'no' || $method->course === null) {
                return;
            }

            $ending = Enrolment::active()->where('course_id', $method->course_id)->where('method', 'self')
                ->whereNull('expiry_warned_at')->where('ends_at', '<=', now()->addDays($settings['notify_days']))->with('user')->get();

            if ($ending->isEmpty()) {
                return;
            }

            $teachers = User::whereIn('id', Enrolment::active()->where('course_id', $method->course_id)->where('role', 'teacher')->select('user_id'))
                ->whereNull('suspended_at')->get();

            foreach ($ending as $enrolment) {
                // Conditional, so two runs at once warn only once.
                if (Enrolment::whereKey($enrolment->id)->whereNull('expiry_warned_at')->update(['expiry_warned_at' => now()])) {
                    Notification::send($settings['notify'] === 'both' ? $teachers->concat([$enrolment->user]) : $teachers, new EnrolmentEnding($enrolment));
                }
            }
        });
    }

    /**
     * The enrolments this method made, ended ones too.
     *
     * @return HasMany<Enrolment, Course>
     */
    public static function people(EnrolmentMethod $method): HasMany
    {
        return $method->course->enrolments()
            ->where('method', $method->type)
            ->when($method->type === 'cohort', fn ($query) => $query->where('method_id', $method->id));
    }

    /** Teachers are in the course through this method, or would come in. Only people who manage the site make or unmake teachers. */
    public static function hasTeachers(EnrolmentMethod $method): bool
    {
        return ($method->settings['role'] ?? null) === CourseRole::Teacher->value
            || self::people($method)->whereNull('ended_at')->where('role', CourseRole::Teacher)->exists();
    }

    private static function spread(EnrolmentMethod $method): void
    {
        self::people($method)->update(['method_enabled' => $method->enabled]);
    }
}
