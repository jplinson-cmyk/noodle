<?php

namespace App\Lesson;

use App\Activities\ActivityType;
use App\Activities\ActivityTypes;
use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Course;
use App\Models\File;
use App\Models\LessonAnswer;
use App\Models\LessonAttempt;
use App\Modules\Activities\GradeColumn;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class LessonType extends ActivityType
{
    /**
     * What the end of a lesson can lead to: any other activity with a page of its own.
     *
     * @return Builder<Activity>
     */
    public static function nextChoices(Course $course, ?int $except): Builder
    {
        $inline = array_filter(ActivityTypes::all(), fn (ActivityType $type) => $type->showsInline());

        return Activity::where('course_id', $course->id)->when($except, fn (Builder $query) => $query->whereKeyNot($except))
            ->whereNotIn('type', array_keys($inline))->orderBy('title')->orderBy('id');
    }

    public function key(): string
    {
        return 'lesson';
    }

    public function label(): string
    {
        return __('Lesson');
    }

    public function description(): string
    {
        return __('Pages with text and questions. Each answer decides which page comes next.');
    }

    public function icon(): string
    {
        return 'map';
    }

    public function category(): string
    {
        return 'interactive';
    }

    public function graded(): bool
    {
        return true;
    }

    public function defaults(): array
    {
        return [
            'shows_progress' => false,
            'shows_score' => false,
            'shows_menu' => false,
            'menu_min_percent' => 0,
            'default_feedback' => true,
            'time_limit_minutes' => null,
            'requires_password' => false,
            'password' => '',
            'allows_review' => false,
            'offers_retry' => false,
            'max_tries' => 1,
            'after_correct' => 'normal',
            'pages_to_show' => 0,
            'is_practice' => false,
            'custom_scoring' => true,
            'allows_retakes' => false,
            'retake_grading' => 'mean',
            'min_questions' => 0,
            'max_points' => '100',
            'pass_points' => '',
            'next_activity_id' => '',
            'media' => null,
            'removes_media' => false,
        ];
    }

    public function rules(): array
    {
        return [
            ...array_map(fn () => ['required', 'boolean'], array_filter($this->defaults(), is_bool(...))),
            'menu_min_percent' => ['required', 'integer', 'between:0,100'],
            'time_limit_minutes' => ['nullable', 'integer', 'between:1,10080'],
            'password' => ['nullable', 'string', 'max:100'],
            'max_tries' => ['required', 'integer', 'between:0,10'],
            'after_correct' => ['required', Rule::in(['normal', 'unseen', 'unanswered'])],
            'pages_to_show' => ['required', 'integer', 'between:0,100'],
            'retake_grading' => ['required', Rule::in(['mean', 'highest'])],
            'min_questions' => ['required', 'integer', 'between:0,100'],
            'max_points' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:999999'],
            'pass_points' => ['nullable', 'numeric', 'decimal:0,2', 'min:0', 'lte:settings.max_points'],
            'next_activity_id' => ['nullable', 'integer'],
            'media' => ['nullable', new AllowedFile],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.lesson.settings';
    }

    /** The password itself never goes back to the browser. */
    public function load(Activity $a): array
    {
        $number = fn ($value) => $value === null ? '' : (string) (float) $value;
        $item = GradeColumn::find($a);

        return [
            ...$a->lesson->only($this->columns()),
            'requires_password' => $a->lesson->password !== null,
            'password' => '',
            'max_points' => $number($item->max_points ?? 100),
            'pass_points' => $number($item?->pass_points),
            'next_activity_id' => $a->lesson->nextActivity->id ?? '',
            'media' => null,
            'removes_media' => false,
        ];
    }

    public function save(Activity $a, array $settings): void
    {
        $settings += $this->defaults();
        $password = $settings['requires_password'] ? (filled($settings['password']) ? $settings['password'] : $a->lesson()->first()?->password) : null;

        if ($settings['requires_password'] && $password === null) {
            throw ValidationException::withMessages(['settings.password' => __('Type a password, or switch it off.')]);
        }

        $next = blank($settings['next_activity_id']) ? null : self::nextChoices($a->course, $a->id)->find((int) $settings['next_activity_id'])
            ?? throw ValidationException::withMessages(['settings.next_activity_id' => __('Choose one of the activities in the list.')]);

        $a->setRelation('lesson', $a->lesson()->updateOrCreate([], [
            ...Arr::only($settings, $this->columns()),
            'time_limit_minutes' => $settings['time_limit_minutes'] ?: null,
            'password' => $password,
            'next_activity_id' => $next?->id,
        ]));

        if ($settings['media'] || $settings['removes_media']) {
            $old = $a->files()->where('collection', 'content')->get();
            $settings['media'] && FileStore::store($a, $settings['media'], 'content', auth()->user());
            $old->each(fn (File $file) => FileStore::delete($file));
        }

        $settings['is_practice']
            ? GradeColumn::close($a, __('A practice lesson has no grade. Choose another completion rule.'))
            : $this->saveGrade($a, (float) $settings['max_points'], $settings['pass_points']);
    }

    public function component(): string
    {
        return 'lesson.lesson-home';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted', 'passed'];
    }

    public function completionLabel(string $rule): string
    {
        return $rule === 'submitted' ? __('Go through the activity to the end') : parent::completionLabel($rule);
    }

    public function staffLinks(Activity $a): array
    {
        return array_values(array_filter([
            Gate::allows('update', $a) ? ['label' => __('Edit pages'), 'url' => route('lesson.pages', $a)] : null,
            ['label' => __('Reports'), 'url' => route('lesson.reports', $a)],
            $a->lesson->pages()->where('type', 'essay')->exists() ? ['label' => __('Mark essays'), 'url' => route('lesson.essays', $a)] : null,
        ]));
    }

    public function duplicate(Activity $from, Activity $to): void
    {
        $settings = ['password' => (string) $from->lesson->password] + $this->load($from);
        // Another course has its own activities.
        $this->save($to, $to->course_id === $from->course_id ? $settings : ['next_activity_id' => ''] + $settings);
        $from->files()->where('collection', 'content')->get()->each(fn (File $file) => FileStore::copy($file, $to));
        Pages::copy($from->lesson->pages, $to);
    }

    public function reset(Activity $a): void
    {
        $attempts = LessonAttempt::where('activity_id', $a->id);
        LessonAnswer::whereIn('lesson_attempt_id', (clone $attempts)->select('id'))->delete();
        $attempts->delete();
    }

    public function submitters(Activity $a): array
    {
        return LessonAttempt::where('activity_id', $a->id)->where('is_preview', false)->whereNotNull('finished_at')->distinct()->pluck('user_id')->all();
    }

    private function saveGrade(Activity $a, float $max, mixed $pass): void
    {
        $item = GradeColumn::open($a);
        $a->setRelation('gradeItem', $item);

        // Scores are shares of the maximum. Going down, they must shrink first or the item refuses.
        if ($max < (float) $item->max_points) {
            Attempts::recordAll($a, $max);
        }

        try {
            $item = GradeBook::updateItem($item, ['max_points' => $max, 'pass_points' => filled($pass) ? $pass : null]);
        } catch (ValidationException $e) {
            throw ValidationException::withMessages(Arr::prependKeysWith($e->errors(), 'settings.'));
        }

        $a->setRelation('gradeItem', $item);
        Attempts::recordAll($a, $max);
        GradeBook::recheckCompletion($item);
    }

    /** @return list<string> the settings kept in the lessons table as they are */
    private function columns(): array
    {
        return array_values(array_diff(array_keys($this->defaults()), ['requires_password', 'password', 'max_points', 'pass_points', 'next_activity_id', 'media', 'removes_media']));
    }
}
