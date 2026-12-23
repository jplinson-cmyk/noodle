<?php

namespace App\Backups;

use App\Activities\ActivityTypes;
use App\Availability\Conditions;
use App\Content\Outline;
use App\Enums\CourseRole;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\RecordField;
use App\Models\Section;
use App\Models\User;
use App\Records\Fields;
use App\Settings\Settings;
use Illuminate\Database\Eloquent\Relations\Relation;
use Illuminate\Database\QueryException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Throwable;

/**
 * Makes a new course from a backup file. Existing rows are never changed.
 *
 * Every value may be forged. Ids in the file only link its own rows to each other: each row gets a new id and a link
 * to anything else is refused. People are matched by email to accounts that exist here; no account is ever made.
 */
final class Restorer
{
    /** @var array<string, array<int, int>> table => [id in the file => new id] */
    private array $map = ['users' => []];

    /** @var list<array{string, string, int, string, string, int}> links to rows that come later */
    private array $late = [];

    /** @var list<array{string, string, int, string}> text that may hold addresses of this course */
    private array $texts = [];

    /** @var list<string> */
    private array $paths = [];

    /** @var array<string, bool> */
    private array $roles = [];

    /** @var array{missing_people: int, missing_files: int, check: list<string>} */
    private array $notes = ['missing_people' => 0, 'missing_files' => 0, 'check' => []];

    private Course $course;

    private function __construct(private Archive $archive, private User $by, private bool $people) {}

    /**
     * Authorise first: CoursePolicy@create.
     *
     * @param  array{title: string, code: string, category_id: int}  $as
     * @return array{Course, array{missing_people: int, missing_files: int, check: list<string>}}
     *
     * @throws BadBackup
     */
    public static function restore(Archive $archive, User $by, array $as, bool $people): array
    {
        $restorer = new self($archive, $by, $people && $archive->manifest['people'] && $by->managesSite());

        try {
            DB::transaction(fn () => $restorer->run($as));
        } catch (Throwable $e) {
            Storage::disk('local')->delete($restorer->paths);

            // PostgreSQL's group 22: a value does not fit its column, such as a title of 300 letters.
            throw $e instanceof QueryException && str_starts_with((string) $e->getCode(), '22')
                ? new BadBackup(__('This file is damaged: some of it cannot be read.'), previous: $e)
                : $e;
        }

        return [$restorer->course->refresh(), $restorer->notes];
    }

    /** @param  array{title: string, code: string, category_id: int}  $as */
    private function run(array $as): void
    {
        if ($this->people) {
            $this->matchPeople();
        }

        foreach (Tables::all($this->people) as $table => $parent) {
            foreach ($this->archive->rows($table) as $row) {
                $this->add($table, $row, $table === 'courses' ? $as : []);

                if ($table === 'courses') {
                    break; // one file, one course
                }
            }

            if ($table === 'courses') {
                $this->course = Course::findOrFail(head($this->map['courses'] ?? []) ?: throw new BadBackup(__('This file is damaged: some of it cannot be read.')));
            }
        }

        foreach ($this->late as [$table, $key, $id, $column, $to, $old]) {
            if ($new = $this->map[$to][$old] ?? null) {
                DB::table($table)->where($key, $id)->update([$column => $new]);
            }
        }

        if ($this->course->sections()->doesntExist()) {
            Outline::begin($this->course, 0);
        }

        $this->files();
        $this->relinkText();
        $this->relinkLists();
        $this->checkActivities();
    }

    private function matchPeople(): void
    {
        foreach (collect($this->archive->rows('users'))->chunk(500) as $some) {
            $emails = $some->filter(fn (array $row) => is_int($row['id'] ?? null) && is_string($row['email'] ?? null))
                ->mapWithKeys(fn (array $row) => [$row['id'] => Str::lower($row['email'])]);
            $here = User::whereIn('email', $emails->unique()->values())->whereNull('erased_at')->sureOfAddress()->pluck('id', 'email');

            $this->map['users'] += $emails->map(fn (string $email) => $here[$email] ?? null)->filter()->all();
            $this->notes['missing_people'] += $some->count() - $emails->filter(fn (string $email) => isset($here[$email]))->count();
        }
    }

    /**
     * @param  array<string, mixed>  $row
     * @param  array<string, mixed>  $fixed
     */
    private function add(string $table, array $row, array $fixed): void
    {
        $columns = Tables::columns($table);
        $links = Tables::links($table);
        $fixed += $this->fixed($table, $row);
        $values = $late = [];

        foreach (array_diff_key($columns, ['id' => 1], $fixed) as $column => $facts) {
            if (! array_key_exists($column, $row)) {
                continue; // a column newer than the file keeps its default
            }

            if (! isset($links[$column])) {
                $value = Tables::clean($table, $column, $row[$column]);

                if ($value !== null || $facts['nullable']) {
                    $values[$column] = $value;
                }

                continue;
            }

            [$to, $new] = $this->follow($links[$column], $row[$column]);

            if ($new === null && $row[$column] !== null) {
                if ($this->comesLater($table, $to) && $facts['nullable']) {
                    $late[] = [$column, $to, (int) $row[$column]];
                } elseif (! $facts['nullable'] || in_array("$table.$column", Tables::KEEP_LINK, true)) {
                    return;
                }
            }

            if ($new === null && ! $facts['nullable']) {
                return;
            }

            $values[$column] = $new;
        }

        if ($table === 'enrolments' && ! $this->mayGive(CourseRole::from($values['role'] ?? 'student'))) {
            return;
        }

        // Entries sort by numbers and print web addresses as links, so these answers must pass the rules of the entry form.
        if ($table === 'record_values' && isset($values['value']) && $field = $this->strictFields()[$values['record_field_id'] ?? 0] ?? null) {
            $passes = Validator::make(['values' => [Fields::key($field) => $values['value']]], Fields::rules(collect([$field])))->passes();
            $values['value'] = $passes ? Fields::store($field, $values['value']) : null;

            if ($values['value'] === null) {
                return;
            }
        }

        // Pages print the choices one by one, so they are a list of texts here as they are in the field editor.
        if ($table === 'record_fields') {
            $values['choices'] = in_array($values['type'] ?? null, Fields::CHOICES, true) ? json_encode(Fields::several($values['choices'] ?? null)) : null;
        }

        if ($table === 'wiki_pages') {
            // Whose page it is stands there a second time as text, and that text decides who may read it.
            $values['space'] = match (true) {
                isset($values['user_id']) => "u{$values['user_id']}",
                isset($values['group_id']) => "g{$values['group_id']}",
                default => 'all',
            };
        }

        $values = $fixed + $values;

        if (isset($columns['id'])) {
            $new = DB::table($table)->insertGetId($values);
            [$key, $id] = ['id', $new];

            if (is_int($row['id'] ?? null)) {
                $this->map[$table][$row['id']] = $new;
            }
        } else {
            DB::table($table)->insert($values);
            [$key, $id] = ['activity_id', $values['activity_id'] ?? 0];
        }

        foreach ($late as [$column, $to, $old]) {
            $this->late[] = [$table, $key, $id, $column, $to, $old];
        }

        foreach ($values as $column => $value) {
            if (is_string($value) && Str::contains(stripslashes($value), ['/files/', '/activities/', '/courses/'])) {
                $this->texts[] = [$table, $key, $id, $column];
            }
        }
    }

    /**
     * Where a link leads now. Anything that points at a course points at the new one.
     *
     * @param  array{string, string}  $link
     * @return array{string, ?int}
     */
    private function follow(array $link, mixed $old): array
    {
        // Settings tables share the id of their activity.
        $to = $link[1] === 'activity_id' ? 'activities' : $link[0];

        return [$to, match (true) {
            $to === 'courses' && isset($this->map['courses']) => head($this->map['courses']),
            is_int($old) => $this->map[$to][$old] ?? null,
            default => null,
        }];
    }

    private function comesLater(string $table, string $to): bool
    {
        $order = array_keys(Tables::all($this->people));

        return in_array($to, $order, true) && array_search($to, $order, true) >= array_search($table, $order, true);
    }

    /**
     * Values this site decides, whatever the file says.
     *
     * @param  array<string, mixed>  $row
     * @return array<string, mixed>
     */
    private function fixed(string $table, array $row): array
    {
        return match ($table) {
            // A draft nobody can join, until someone has looked at it.
            'courses' => [
                'is_published' => false, 'self_enrolment' => false, 'hidden_by_category' => false, 'id_number' => null,
                'created_at' => now(), 'updated_at' => now(), 'deleted_at' => null,
            ],
            // Any other type would reach people outside the course.
            'calendar_events' => ['type' => 'course', 'user_id' => $this->by->id, 'subscription_id' => null],
            // Without its secret a tool cannot be used, so it waits for someone to set it up.
            'lti_tools' => ['course_id' => head($this->map['courses']), 'client_id' => (string) Str::uuid(), 'is_enabled' => false],
            'scales' => ['course_id' => head($this->map['courses'])],
            'enrolments' => [
                'method' => 'manual', 'method_id' => null, 'method_enabled' => true,
                ...($row['method_enabled'] ?? true) ? [] : ['status' => 'suspended'],
            ],
            default => [],
        };
    }

    /**
     * Choices are not here: a teacher may have taken one off the list since, and Fields::several() reads any answer.
     *
     * @return array<int, RecordField> the restored fields whose answers are more than text, by id
     */
    private function strictFields(): array
    {
        return once(fn () => RecordField::withTrashed()->whereIntegerInRaw('id', $this->map['record_fields'] ?? [])
            ->whereIn('type', ['number', 'date', 'url', 'location'])->get()->keyBy('id')->all());
    }

    private function mayGive(CourseRole $role): bool
    {
        return $this->roles[$role->value] ??= Gate::forUser($this->by)->allows('create', [Enrolment::class, $this->course, $role]);
    }

    private function files(): void
    {
        $limit = (int) Settings::get('max_upload_mb') * 1024 * 1024;

        foreach ($this->archive->rows('files') as $row) {
            $class = Relation::getMorphedModel(is_string($row['attachable_type'] ?? null) ? $row['attachable_type'] : '');
            $table = $class ? (new $class)->getTable() : '';
            $owner = array_key_exists($table, Tables::all($this->people)) && is_int($row['attachable_id'] ?? null)
                ? $this->map[$table][$row['attachable_id']] ?? null
                : null;

            // Never users: that would put files among someone's private ones.
            if ($owner === null || ! is_int($row['id'] ?? null) || ! is_string($row['name'] ?? null) || preg_match('/^[a-z_]{1,30}$/D', $row['collection'] ?? '') !== 1) {
                continue;
            }

            $path = $this->archive->extract($row['id'], $limit);

            try {
                $file = FileStore::store(
                    (new $class)->forceFill(['id' => $owner]),
                    $path === null ? throw ValidationException::withMessages([]) : new UploadedFile($path, $row['name'], test: true),
                    $row['collection'],
                    User::find($this->map['users'][$row['uploaded_by'] ?? 0] ?? null) ?? $this->by,
                );
            } catch (ValidationException) {
                $this->notes['missing_files']++; // too large or not an allowed type any more

                continue;
            } finally {
                if ($path !== null && is_file($path)) {
                    unlink($path);
                }
            }

            $this->paths[] = $file->path;
            $this->map['files'][$row['id']] = $file->id;

            if (is_string($folder = $row['folder'] ?? null) && preg_match('~^(?!.*\.\.)[^\\\\\x00-\x1F]{1,255}$~uD', $folder)) {
                $file->update(['folder' => trim($folder, '/')]);
            }
        }
    }

    /** Pictures and links inside text still have the old addresses. */
    private function relinkText(): void
    {
        $swap = fn (string $text): string => preg_replace_callback(
            // Only an address on this site: nothing but a space, bracket or quote before the slash.
            '~(?<![^\s("\'<=\[])/(files|activities|courses)/(\d{1,18})(?!\d)~',
            fn (array $m) => isset($this->map[$m[1]][(int) $m[2]]) ? "/{$m[1]}/".$this->map[$m[1]][(int) $m[2]] : $m[0],
            $text,
        ) ?? $text;

        foreach ($this->texts as [$table, $key, $id, $column]) {
            $old = (string) DB::table($table)->where($key, $id)->value($column);

            if (Tables::isList($table, $column)) {
                $list = [json_decode($old, true)]; // in a list, because it may be one text
                array_walk_recursive($list, function (&$value) use ($swap): void {
                    $value = is_string($value) ? $swap($value) : $value;
                });
                $new = json_encode($list[0]);
            } else {
                $new = $swap($old);
            }

            if ($new !== $old) {
                DB::table($table)->where($key, $id)->update([$column => $new]);
            }
        }
    }

    /** Ids inside lists and answers: restrictions, completion conditions, lesson jumps and the files of entries. */
    private function relinkLists(): void
    {
        $course = $this->course;
        $ids = [
            'activities' => $this->map['activities'] ?? [], 'items' => $this->map['grade_items'] ?? [],
            'groups' => $this->map['groups'] ?? [], 'groupings' => $this->map['groupings'] ?? [],
        ];

        foreach ([Section::class, Activity::class] as $model) {
            foreach ($model::where('course_id', $course->id)->whereNotNull('availability')->get() as $item) {
                try {
                    $rules = Conditions::clean($course, Conditions::forInput(Conditions::remap($item->availability, $ids)), $item instanceof Activity ? $item->id : null);
                    $item->forceFill(['availability' => $rules])->saveQuietly();
                } catch (Throwable) {
                    // Dropping a rule would open it to everyone, so it stays shut until someone has looked.
                    $item->forceFill(['availability' => null, 'is_visible' => false])->saveQuietly();
                    $this->notes['check'][] = $item->title;
                }
            }
        }

        $options = $course->format_options ?? [];
        $course->forceFill([
            'format_options' => array_filter([
                'layout' => ($options['layout'] ?? null) === 'one' ? 'one' : null,
                'activity_id' => $ids['activities'][is_int($options['activity_id'] ?? null) ? $options['activity_id'] : 0] ?? null,
            ]) ?: null,
            'completion_criteria' => $this->criteria($course->completion_criteria, $ids['activities']),
        ])->saveQuietly();

        foreach (array_chunk($this->map['lesson_pages'] ?? [], 500) as $some) {
            foreach (DB::table('lesson_pages')->whereIn('id', $some)->pluck('answers', 'id') as $id => $answers) {
                $new = collect(json_decode($answers, true))->map(fn ($answer) => is_array($answer) && is_numeric($answer['jump'] ?? null)
                    ? ['jump' => (string) ($this->map['lesson_pages'][(int) $answer['jump']] ?? 'next')] + $answer
                    : $answer)->toJson();
                DB::table('lesson_pages')->where('id', $id)->update(['answers' => $new]);
            }
        }

        // A database that sorts by one of its own fields keeps the id of that field as text.
        foreach (DB::table('record_sets')->whereIn('activity_id', $ids['activities'])->pluck('sort_by', 'activity_id') as $id => $sort) {
            if (ctype_digit((string) $sort)) {
                DB::table('record_sets')->where('activity_id', $id)->update(['sort_by' => $this->map['record_fields'][(int) $sort] ?? 'added']);
            }
        }

        // The answer to a picture or file field is the number of the file. Without its file it is no answer.
        $fields = RecordField::withTrashed()->whereIntegerInRaw('id', $this->map['record_fields'] ?? [])->whereIn('type', Fields::FILES)->pluck('id');

        foreach (DB::table('record_values')->whereIntegerInRaw('record_field_id', $fields)->pluck('value', 'id') as $id => $old) {
            $new = $this->map['files'][(int) $old] ?? null;
            $row = DB::table('record_values')->where('id', $id);
            $new === null ? $row->delete() : $row->update(['value' => (string) $new]);
        }

        $this->relinkIds('enrolments', 'completed_activity_ids', 'activities');
        $this->relinkIds('submissions', 'confirmed_by', 'users');
    }

    private function relinkIds(string $table, string $column, string $to): void
    {
        foreach (array_chunk($this->map[$table] ?? [], 500) as $some) {
            foreach (DB::table($table)->whereIn('id', $some)->whereNotNull($column)->pluck($column, 'id') as $id => $old) {
                $new = array_values(array_filter(array_map(fn ($value) => is_int($value) ? $this->map[$to][$value] ?? null : null, json_decode($old, true))));
                DB::table($table)->where('id', $id)->update([$column => json_encode($new)]);
            }
        }
    }

    /**
     * @param  array<string, mixed>|null  $given
     * @param  array<int, int>  $activities
     * @return array<string, mixed>|null
     */
    private function criteria(?array $given, array $activities): ?array
    {
        $any = fn (mixed $match) => $match === 'any' ? 'any' : 'all';
        $list = $given['activities'] ?? null;

        try {
            return $given === null ? null : [
                'match' => $any($given['match'] ?? null),
                'activities' => ! is_array($list) ? null : [
                    'match' => $any($list['match'] ?? null),
                    'ids' => is_array($list['ids'] ?? null) ? array_values(array_intersect_key($activities, array_flip(array_filter($list['ids'], is_int(...))))) : null,
                ],
                'date' => is_string($given['date'] ?? null) ? Date::parse($given['date'])->toDateTimeString() : null,
                'grade' => is_numeric($given['grade'] ?? null) ? min(100, max(0, $given['grade'] + 0)) : null,
                'self' => (bool) ($given['self'] ?? false),
            ];
        } catch (Throwable) {
            return null;
        }
    }

    /** The rules of the settings form apply to a file too. What breaks them is hidden and named, so staff can put it right. */
    private function checkActivities(): void
    {
        $types = ActivityTypes::all();

        Activity::where('course_id', $this->course->id)->chunkById(200, fn (Collection $some) => $some->each(function (Activity $activity) use ($types): void {
            $type = $types[$activity->type] ?? null;

            if ($type === null) {
                $activity->delete(); // made with a part this site does not have
                $this->notes['check'][] = $activity->title;

                return;
            }

            try {
                $rules = collect($type->rules())->mapWithKeys(fn ($rules, string $key) => [Str::start($key, 'settings.') => $rules])->all();
                $good = Validator::make(['settings' => $type->load($activity) + $type->defaults()], $rules)->passes();
            } catch (Throwable) {
                $good = false;
            }

            if (! $good || ! in_array($activity->completion_rule->value, $type->completionRules(), true)) {
                $activity->forceFill(['is_visible' => false, 'completion_rule' => $good ? 'none' : $activity->completion_rule])->saveQuietly();
                $this->notes['check'][] = $activity->title;
            }
        }));
    }
}
