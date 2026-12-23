<?php

namespace App\Livewire\Courses;

use App\Content\SubsectionType;
use App\Groups\Groups;
use App\Models\Course;
use App\Settings\Settings;
use App\Support\LocalTime;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Form;

class CourseForm extends Form
{
    public const array FORMATS = ['sections' => 'Custom sections', 'weekly' => 'Weekly sections', 'single' => 'Single activity'];

    /** Megabytes offered for one course, below the site limit. */
    private const array UPLOAD_SIZES = [1, 2, 5, 10, 20, 50, 100, 200, 500];

    public string $title = '';

    public string $code = '';

    public string $category_id = '';

    public string $id_number = '';

    public bool $is_published = false;

    public string $summary = '';

    public ?string $starts_at = null;

    public ?string $ends_at = null;

    public string $format = 'sections';

    /** all sections on one page, or one section on each. */
    public string $layout = 'all';

    /** The activity a "single activity" course opens. */
    public string|int|null $activity_id = '';

    /** Only asked for a new course. */
    public string|int $sections = 4;

    public bool $show_grades = true;

    public bool $show_dates = true;

    public bool $show_completion_conditions = true;

    public string|int|null $max_upload_mb = '';

    public bool $completion_enabled = true;

    public string $group_mode = 'none';

    public bool $group_mode_forced = false;

    public string|int|null $default_grouping_id = '';

    /** What an admin chose for new courses. */
    public function fillDefaults(): void
    {
        $days = Settings::get('course_default_end_after_days');
        $start = substr(LocalTime::forInput(now()), 0, 10).'T00:00';

        $this->fill([
            'category_id' => (string) Settings::get('course_default_category'),
            'is_published' => (bool) Settings::get('course_default_published'),
            'show_grades' => (bool) Settings::get('course_default_show_grades'),
            'completion_enabled' => (bool) Settings::get('course_default_completion'),
            'starts_at' => $start,
            'ends_at' => $days ? LocalTime::forInput(LocalTime::toUtc($start)->addDays((int) $days)) : null,
        ]);
    }

    public function fillFrom(Course $course): void
    {
        $this->fill([
            ...$course->only([
                'title', 'code', 'is_published', 'format', 'show_grades', 'show_dates', 'show_completion_conditions',
                'completion_enabled',
            ]),
            'group_mode' => $course->group_mode ?? 'none',
            'group_mode_forced' => (bool) $course->group_mode_forced,
            'category_id' => (string) $course->category_id,
            'id_number' => (string) $course->id_number,
            'summary' => (string) $course->summary,
            'starts_at' => LocalTime::forInput($course->starts_at),
            'ends_at' => LocalTime::forInput($course->ends_at),
            'layout' => $course->format_options['layout'] ?? 'all',
            'activity_id' => $course->format_options['activity_id'] ?? '',
            'max_upload_mb' => isset(self::uploadSizes()[$course->max_upload_mb ?? 0]) ? $course->max_upload_mb : '', // the site limit may be lower now
            'default_grouping_id' => $course->default_grouping_id ?? '',
        ]);
    }

    /**
     * Validated column values. Only people who may create courses choose the category, because that puts the course among others.
     *
     * @return array<string, mixed>
     */
    public function values(?Course $course = null): array
    {
        $here = fn (string $table) => Rule::exists($table, 'id')->where('course_id', $course->id ?? 0);

        $rules = [
            'title' => ['required', 'string', 'max:200'],
            'code' => ['required', 'string', 'max:50', Rule::unique('courses', 'code')->ignore($course)],
            'id_number' => ['nullable', 'string', 'max:100'],
            'is_published' => ['boolean'],
            'summary' => ['nullable', 'string', 'max:5000'],
            'starts_at' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'ends_at' => ['nullable', 'date_format:Y-m-d\TH:i', Rule::when(filled($this->starts_at), ['after:starts_at'])],
            'format' => ['required', Rule::in(array_keys(self::FORMATS))],
            'layout' => ['required', Rule::in(['all', 'one'])],
            'activity_id' => [
                Rule::requiredIf(fn () => $this->format === 'single' && $course?->activities()->where('type', '!=', SubsectionType::KEY)->exists()),
                'nullable', 'integer', $here('activities')->withoutTrashed(),
            ],
            'show_grades' => ['boolean'],
            'show_dates' => ['boolean'],
            'show_completion_conditions' => ['boolean'],
            'max_upload_mb' => ['nullable', 'integer', Rule::in(array_keys(self::uploadSizes()))],
            'completion_enabled' => ['boolean'],
            'group_mode' => ['required', Rule::in(array_keys(Groups::MODES))],
            'group_mode_forced' => ['boolean'],
            'default_grouping_id' => ['nullable', 'integer', $here('groupings')],
        ];

        if (Gate::allows('create', Course::class)) {
            $rules['category_id'] = ['required', 'integer', Rule::exists('categories', 'id')];
        }

        $values = $this->validate($rules, [
            'code.unique' => __('Another course uses this short name. Deleted courses keep theirs.'),
            'ends_at.after' => __('The course must end after it starts.'),
            'activity_id.required' => __('Choose the activity this course opens.'),
        ], [
            'title' => __('course full name'),
            'code' => __('course short name'),
            'category_id' => __('category'),
            'id_number' => __('course ID number'),
            'starts_at' => __('start date'),
            'ends_at' => __('end date'),
            'activity_id' => __('activity'),
            'max_upload_mb' => __('maximum upload size'),
            'default_grouping_id' => __('default grouping'),
        ]);

        $options = ['layout' => $values['layout'], 'activity_id' => filled($values['activity_id']) ? (int) $values['activity_id'] : null];
        unset($values['layout'], $values['activity_id']);

        return [
            ...$values,
            'id_number' => $values['id_number'] ?: null,
            'starts_at' => LocalTime::toUtc($values['starts_at'] ?: null),
            'ends_at' => LocalTime::toUtc($values['ends_at'] ?: null),
            'format_options' => $options,
            'max_upload_mb' => filled($values['max_upload_mb']) ? (int) $values['max_upload_mb'] : null,
            'default_grouping_id' => filled($values['default_grouping_id']) ? (int) $values['default_grouping_id'] : null,
        ];
    }

    /** @return array<int, string> */
    public static function uploadSizes(): array
    {
        $sizes = array_filter(self::UPLOAD_SIZES, fn (int $size) => $size < (int) Settings::get('max_upload_mb'));

        return array_combine($sizes, array_map(fn (int $size) => __(':size MB', ['size' => $size]), $sizes));
    }
}
