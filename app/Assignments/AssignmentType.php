<?php

namespace App\Assignments;

use App\Activities\ActivityType;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Enums\SubmissionStatus;
use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\File;
use App\Models\Submission;
use App\Models\User;
use App\Support\LocalTime;
use Illuminate\Support\Arr;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class AssignmentType extends ActivityType
{
    /** Changing one of these after work exists would expose names or mix up whose work it is. */
    private const FIXED_ONCE_USED = ['blind', 'workflow', 'team_submission'];

    /** Settings stored under the same name in the assignments table. */
    private const COLUMNS = [
        'accepts_text', 'accepts_files', 'max_files', 'max_file_mb', 'word_limit',
        'feedback_comments', 'feedback_files', 'offline_worksheet',
        'require_submit', 'require_statement', 'reopen', 'max_attempts',
        'team_submission', 'team_require_group', 'team_all_submit',
        'notify_graders', 'notify_late', 'notify_students',
        'grading_method', 'blind', 'workflow', 'allocation', 'hide_grader',
    ];

    public function dateLabels(): array
    {
        return ['opens_at' => __('Allow submissions from'), 'due_at' => __('Due date'), 'closes_at' => __('Cut-off date')];
    }

    public function key(): string
    {
        return 'assignment';
    }

    public function label(): string
    {
        return __('Assignment');
    }

    public function description(): string
    {
        return __('Students write or upload work, and staff mark it.');
    }

    public function icon(): string
    {
        return 'clipboard-document-check';
    }

    public function category(): string
    {
        return 'assessment';
    }

    public function defaults(): array
    {
        return [
            'extra_files' => [],
            'remove_files' => [],
            'accepts_text' => false,
            'accepts_files' => true,
            'max_files' => 5,
            'max_file_mb' => '',
            'word_limit' => '',
            'file_types' => '',
            'feedback_comments' => true,
            'feedback_files' => false,
            'offline_worksheet' => false,
            'require_submit' => true,
            'require_statement' => false,
            'reopen' => 'manual',
            'max_attempts' => '',
            'team_submission' => false,
            'team_require_group' => false,
            'team_all_submit' => false,
            'notify_graders' => false,
            'notify_late' => false,
            'notify_students' => true,
            'remind_at' => '',
            'grade_type' => 'value',
            'scale_id' => '',
            'max_points' => '100',
            'pass_points' => '',
            'category_id' => '',
            'grading_method' => 'simple',
            'blind' => false,
            'workflow' => false,
            'allocation' => false,
            'hide_grader' => false,
        ];
    }

    public function rules(): array
    {
        $switches = array_filter($this->defaults(), 'is_bool');

        return array_map(fn () => ['boolean'], $switches) + [
            'extra_files' => ['array', 'max:10'],
            'extra_files.*' => [new AllowedFile],
            'remove_files' => ['array'],
            'remove_files.*' => ['integer'],
            'max_files' => ['required', 'integer', 'between:1,20'],
            'max_file_mb' => ['nullable', 'integer', 'between:1,1000'],
            'word_limit' => ['nullable', 'integer', 'between:1,100000'],
            'file_types' => ['nullable', 'string', 'max:200', 'regex:/^[a-z0-9., ]+$/i'],
            'reopen' => ['required', Rule::in(['manual', 'until_pass'])],
            'max_attempts' => ['nullable', 'integer', 'between:1,30'],
            'remind_at' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'grade_type' => ['required', Rule::in(['value', 'scale', 'none'])],
            'scale_id' => ['nullable', 'required_if:settings.grade_type,scale', 'integer'],
            'max_points' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:999999'],
            'pass_points' => ['nullable', 'numeric', 'decimal:0,2', 'min:0', 'lte:settings.max_points'],
            'category_id' => ['nullable', 'integer'],
            'grading_method' => ['required', Rule::in(array_keys(self::gradingMethods()))],
        ];
    }

    /** @return array<string, string> */
    public static function gradingMethods(): array
    {
        return ['simple' => __('Simple direct grading'), 'guide' => __('Marking guide'), 'rubric' => __('Rubric')];
    }

    public function settingsView(): string
    {
        return 'livewire.assignments.settings';
    }

    public function load(Activity $a): array
    {
        $assignment = $a->assignment;
        $item = GradeBook::itemFor($a);
        $number = fn ($value) => $value === null ? '' : (string) (float) $value;

        return [
            ...array_map(fn ($value) => $value ?? '', $assignment->only(self::COLUMNS)),
            'extra_files' => [],
            'remove_files' => [],
            'file_types' => (string) $assignment->file_types,
            'remind_at' => (string) LocalTime::forInput($assignment->remind_at),
            'grade_type' => $item->type === 'text' ? 'none' : $item->type,
            'scale_id' => $item->scale_id ?? '',
            'max_points' => $number($item->max_points),
            'pass_points' => $number($item->pass_points),
            'category_id' => $item->category_id ?? '',
        ];
    }

    public function save(Activity $a, array $settings): void
    {
        $settings += $this->defaults();
        $values = array_map(fn ($value) => $value === '' ? null : $value, Arr::only($settings, self::COLUMNS));
        $current = $a->assignment()->first();

        // Marks count too: turning the workflow on would show the hidden ones to students.
        if ($current && (Submission::query()->where('activity_id', $a->id)->exists() || GradeBook::itemFor($a)->grades()->whereNotNull('points')->exists())) {
            foreach (self::FIXED_ONCE_USED as $field) {
                if ($current->{$field} !== (bool) $values[$field]) {
                    throw ValidationException::withMessages(['settings.'.$field => __('There is work or a grade already, so this cannot change any more.')]);
                }
            }
        }

        $isValue = $settings['grade_type'] === 'value';

        $assignment = $a->assignment()->updateOrCreate([], [
            ...$values,
            'grading_method' => $isValue ? $values['grading_method'] : 'simple',
            'file_types' => implode(', ', self::extensions($settings['file_types'])) ?: null,
            'remind_at' => LocalTime::toUtc($settings['remind_at']),
            'allocation' => $values['workflow'] && $values['allocation'],
            'team_all_submit' => $values['team_submission'] && $values['team_all_submit'],
        ]);
        $a->setRelation('assignment', $assignment);

        $a->files()->where('collection', 'content')->whereKey($settings['remove_files'] ?? [])->get()
            ->each(fn (File $file) => FileStore::delete($file));

        foreach ($settings['extra_files'] ?? [] as $file) {
            FileStore::store($a, $file, 'content', auth()->user());
        }

        try {
            $item = GradeBook::updateItem(GradeBook::itemFor($a), [
                'type' => $settings['grade_type'],
                'scale_id' => $settings['grade_type'] === 'scale' ? $settings['scale_id'] : null,
                'category_id' => $settings['category_id'] ?: null,
                'pass_points' => $isValue && filled($settings['pass_points']) ? $settings['pass_points'] : null,
                ...($isValue ? ['max_points' => $settings['max_points']] : []),
                // The workflow decides per student, so the item itself is open.
                ...($assignment->workflow && ! $current?->workflow ? ['is_visible' => true] : []),
            ]);
        } catch (ValidationException $e) {
            $errors = Arr::prependKeysWith($e->errors(), 'settings.');

            throw ValidationException::withMessages(array_key_exists('settings.type', $errors) ? $errors + ['settings.grade_type' => $errors['settings.type']] : $errors);
        }

        // The completion rule may have just changed, so apply it to work already sent and marked.
        GradeBook::recheckCompletion($item);

        if ($a->completion_rule === CompletionRule::Submitted) {
            User::query()->whereKey($this->submitters($a))->with('enrolments')->get()
                ->each(fn (User $student) => Completion::record($a, $student, 'submitted'));
        }
    }

    public function component(): string
    {
        return 'assignments.assignment-home';
    }

    public function graded(): bool
    {
        return true;
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted', 'passed'];
    }

    /** @return list<array{label: string, url: string}> */
    public function staffLinks(Activity $a): array
    {
        $teaches = auth()->user()?->can('update', $a);
        $method = $a->assignment->grading_method;

        return array_values(array_filter([
            ['label' => __('Submissions'), 'url' => route('assignments.submissions', $a)],
            $teaches && $method !== 'simple' ? ['label' => __('Advanced grading'), 'url' => route('assignments.grading-form', $a)] : null,
            $teaches ? ['label' => __('Overrides'), 'url' => route('assignments.overrides', $a)] : null,
        ]));
    }

    public function duplicate(Activity $from, Activity $to): void
    {
        parent::duplicate($from, $to);

        $from->assignment->gradingForms->each(fn ($form) => AdvancedGrading::copy($form, $to));
    }

    public function reset(Activity $a): void
    {
        Submissions::deleteAll($a);
    }

    /** Every member of a group that has handed in counts. */
    public function submitters(Activity $a): array
    {
        return Submission::query()->with('user')->where('activity_id', $a->id)->where('status', '!=', SubmissionStatus::Draft)
            ->get(['id', 'activity_id', 'user_id', 'group_id'])
            ->unique(fn (Submission $work) => $work->group_id ? 'g'.$work->group_id : $work->user_id)
            ->flatMap(fn (Submission $work) => $work->group_id
                ? Submissions::people($work->setRelation('activity', $a))->pluck('id')
                : [$work->user_id])
            ->unique()->values()->all();
    }

    /** @return list<string> lower-case extensions without dots */
    public static function extensions(?string $typed): array
    {
        return array_values(array_unique(preg_split('/[\s,.]+/', strtolower((string) $typed), -1, PREG_SPLIT_NO_EMPTY)));
    }
}
