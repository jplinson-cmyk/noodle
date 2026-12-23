<?php

namespace App\Quizzes;

use App\Activities\ActivityType;
use App\Enums\AttemptStatus;
use App\Enums\GradingMethod;
use App\Enums\QuestionBehaviour;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\QuizFeedbackBand;
use App\Quizzes\Authoring\QuizContents;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Route;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class QuizType extends ActivityType
{
    /** Seconds in each unit a teacher can choose. */
    public const UNITS = ['minutes' => 60, 'hours' => 3600, 'days' => 86400];

    /** The longest time limit the column holds, in minutes. */
    private const LONGEST_LIMIT = 30000;

    /** The longest grace period or delay, in seconds. The columns are signed 32-bit numbers on PostgreSQL. */
    private const LONGEST_WAIT = 20000 * 86400;

    private const MOST_BANDS = 50;

    public function key(): string
    {
        return 'quiz';
    }

    public function label(): string
    {
        return __('Quiz');
    }

    public function description(): string
    {
        return __('Questions that mark themselves, with essays marked by staff.');
    }

    public function icon(): string
    {
        return 'question-mark-circle';
    }

    public function category(): string
    {
        return 'assessment';
    }

    public function defaults(): array
    {
        return [
            'time_limit' => '',
            'time_limit_unit' => 'minutes',
            'time_expiry_action' => 'submit',
            'grace' => '1',
            'grace_unit' => 'days',
            'max_attempts' => '',
            'grading_method' => 'highest',
            'max_points' => '100',
            'pass_points' => '',
            'questions_per_page' => '1',
            'navigation' => 'free',
            'shuffle_within' => false,
            'behaviour' => 'deferred',
            'builds_on_last' => false,
            'review' => ReviewOptions::defaults(),
            'show_user_picture' => 'none',
            'decimals_grade' => '2',
            'decimals_marks' => '',
            'password' => '',
            'remove_password' => false,
            'delay_first' => '',
            'delay_first_unit' => 'hours',
            'delay_later' => '',
            'delay_later_unit' => 'hours',
            'band_rows' => 5,
            'band_texts' => [],
            'band_bounds' => [],
        ];
    }

    public function rules(): array
    {
        $time = ['nullable', 'integer', 'min:1', 'max:'.self::LONGEST_LIMIT];
        $unit = ['required', Rule::in(array_keys(self::UNITS))];

        return [
            'time_limit' => $time,
            'time_limit_unit' => $unit,
            'time_expiry_action' => ['required', Rule::in(['submit', 'grace', 'abandon'])],
            'grace' => ['nullable', 'required_if:settings.time_expiry_action,grace', 'integer', 'min:1', 'max:'.self::LONGEST_LIMIT],
            'grace_unit' => $unit,
            'max_attempts' => ['nullable', 'integer', 'between:1,100'],
            'grading_method' => ['required', Rule::enum(GradingMethod::class)],
            'max_points' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:999999'],
            'pass_points' => ['nullable', 'numeric', 'decimal:0,2', 'min:0', 'lte:settings.max_points'],
            'questions_per_page' => ['required', 'integer', 'between:0,50'],
            'navigation' => ['required', Rule::in(['free', 'sequential'])],
            'shuffle_within' => ['boolean'],
            'behaviour' => ['required', Rule::enum(QuestionBehaviour::class)],
            'builds_on_last' => ['boolean'],
            'review' => ['required', 'array:'.implode(',', ReviewOptions::WHEN)],
            'review.*' => ['array:'.implode(',', ReviewOptions::WHAT)],
            'review.*.*' => ['boolean'],
            'show_user_picture' => ['required', Rule::in(['none', 'small', 'large'])],
            'decimals_grade' => ['required', 'integer', 'between:0,5'],
            'decimals_marks' => ['nullable', 'integer', 'between:0,5'],
            'password' => ['nullable', 'string', 'max:72'],
            'remove_password' => ['boolean'],
            'delay_first' => $time,
            'delay_first_unit' => $unit,
            'delay_later' => $time,
            'delay_later_unit' => $unit,
            'band_rows' => ['integer', 'between:1,'.self::MOST_BANDS],
            'band_texts' => ['array', 'max:'.self::MOST_BANDS],
            'band_texts.*' => ['nullable', 'string', 'max:5000'],
            'band_bounds' => ['array', 'max:'.self::MOST_BANDS],
            'band_bounds.*' => ['nullable', 'string', 'regex:/^\d+(\.\d+)?\s*%?$/'],
        ];
    }

    public function dateLabels(): array
    {
        return ['opens_at' => __('Open the quiz'), 'due_at' => __('Due date'), 'closes_at' => __('Close the quiz')];
    }

    public function placesDates(): bool
    {
        return true;
    }

    public function settingsView(): string
    {
        return 'livewire.quizzes.authoring.settings';
    }

    public function load(Activity $a): array
    {
        $quiz = $a->quiz;
        $item = GradeBook::itemFor($a);
        $bands = $quiz->feedbackBands;
        $number = fn (mixed $value) => $value === null ? '' : (string) (float) $value;

        return [
            ...$this->defaults(),
            ...$this->split('time_limit', $quiz->time_limit_minutes === null ? null : $quiz->time_limit_minutes * 60),
            'time_expiry_action' => $quiz->time_expiry_action,
            ...$this->split('grace', $quiz->grace_seconds ?? self::UNITS['days']),
            'max_attempts' => $number($quiz->max_attempts),
            'grading_method' => $quiz->grading_method->value,
            'max_points' => $number($item->max_points),
            'pass_points' => $number($item->pass_points),
            'questions_per_page' => (string) $quiz->questions_per_page,
            'navigation' => $quiz->navigation,
            'shuffle_within' => $quiz->shuffle_within,
            'behaviour' => $quiz->behaviour->value,
            'builds_on_last' => $quiz->builds_on_last,
            'review' => array_replace_recursive(ReviewOptions::defaults(), $quiz->review ?? []),
            'show_user_picture' => $quiz->show_user_picture,
            'decimals_grade' => (string) $quiz->decimals_grade,
            'decimals_marks' => $number($quiz->decimals_marks),
            'has_password' => $quiz->password !== null, // only read by the form; it has no rule, so it never comes back to save()
            ...$this->split('delay_first', $quiz->delay_first_seconds),
            ...$this->split('delay_later', $quiz->delay_later_seconds),
            'band_rows' => max(5, $bands->count()),
            'band_texts' => $bands->pluck('text')->all(),
            // The lowest band always ends at 0%, so it has no field.
            'band_bounds' => $bands->slice(0, -1)->map(fn (QuizFeedbackBand $band) => (float) $band->min_percent.'%')->values()->all(),
        ];
    }

    public function save(Activity $a, array $settings): void
    {
        $limit = $this->join($settings, 'time_limit', self::LONGEST_LIMIT * 60);
        $bands = $this->bands($settings);

        $quiz = $a->quiz()->updateOrCreate([], [
            'time_limit_minutes' => $limit === null ? null : intdiv($limit, 60),
            'time_expiry_action' => $settings['time_expiry_action'],
            'grace_seconds' => $settings['time_expiry_action'] === 'grace' ? $this->join($settings, 'grace') : null,
            'max_attempts' => $settings['max_attempts'] ?: null,
            'grading_method' => $settings['grading_method'],
            'questions_per_page' => (int) $settings['questions_per_page'],
            'navigation' => $settings['navigation'],
            'shuffle_within' => (bool) $settings['shuffle_within'],
            'behaviour' => $settings['behaviour'],
            'builds_on_last' => (bool) $settings['builds_on_last'],
            'review' => $this->review($settings),
            'show_user_picture' => $settings['show_user_picture'],
            'decimals_grade' => (int) $settings['decimals_grade'],
            'decimals_marks' => filled($settings['decimals_marks']) ? (int) $settings['decimals_marks'] : null,
            'delay_first_seconds' => $this->join($settings, 'delay_first'),
            'delay_later_seconds' => $this->join($settings, 'delay_later'),
            ...match (true) {
                (bool) $settings['remove_password'] => ['password' => null],
                filled($settings['password']) => ['password' => $settings['password']],
                default => [],
            },
        ]);
        $a->setRelation('quiz', $quiz);

        $quiz->feedbackBands()->delete();
        $quiz->feedbackBands()->createMany($bands);

        try {
            $item = GradeBook::updateItem(GradeBook::itemFor($a), [
                'max_points' => $settings['max_points'],
                'pass_points' => filled($settings['pass_points']) ? $settings['pass_points'] : null,
            ]);
        } catch (ValidationException $e) {
            throw ValidationException::withMessages(Arr::prependKeysWith($e->errors(), 'settings.'));
        }

        if ($quiz->wasChanged('grading_method')) {
            AttemptGrader::recordAllScores($a);
        }

        if (! $quiz->wasRecentlyCreated) {
            Attempts::retime($a); // the dates or the time limit may be new
        }

        // The pass mark may be new, so check again who has passed.
        GradeBook::recheckCompletion($item);
    }

    public function component(): string
    {
        return 'quizzes.taking.quiz-home';
    }

    public function graded(): bool
    {
        return true;
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'submitted', 'passed'];
    }

    public function staffLinks(Activity $a): array
    {
        $edit = Gate::allows('update', $a);
        $results = Route::has('quizzes.reports') ? 'quizzes.reports' : 'quizzes.attempts';

        return array_values(array_filter([
            $edit ? ['label' => __('Questions'), 'url' => route('quizzes.questions', $a), 'current' => request()->routeIs('quizzes.questions')] : null,
            ['label' => __('Results'), 'url' => route($results, $a), 'current' => request()->routeIs($results, 'quizzes.attempts', 'quizzes.mark')],
            $edit && Route::has('quizzes.overrides')
                ? ['label' => __('Overrides'), 'url' => route('quizzes.overrides', $a), 'current' => request()->routeIs('quizzes.overrides')] : null,
        ]));
    }

    /**
     * Every tab of a quiz page, for pages outside the shared activity page.
     *
     * @return list<array{label: string, url: string, current?: bool}>
     */
    public static function tabs(Activity $a): array
    {
        return [
            ['label' => __('Quiz'), 'url' => route('activities.show', $a)],
            ...Gate::allows('update', $a) ? [['label' => __('Settings'), 'url' => route('activities.edit', $a)]] : [],
            ...(new self)->staffLinks($a),
        ];
    }

    /** Also copies sections, questions and overall feedback. In another course the questions go into that course's bank. */
    public function duplicate(Activity $from, Activity $to): void
    {
        parent::duplicate($from, $to);

        $to->quiz->update($from->quiz->only('password')); // stored scrambled, so the form never holds it
        QuizContents::copy($from, $to);
    }

    /** Attempts go, and with them their answers. So do personal overrides; group overrides stay. */
    public function reset(Activity $a): void
    {
        DB::transaction(function () use ($a) {
            QuizAnswer::whereIn('quiz_attempt_id', $a->attempts()->select('id'))->delete();
            $a->attempts()->lazyById()->each(fn (QuizAttempt $attempt) => $attempt->delete()); // one by one, so that their files go too
            $a->quiz->overrides()->whereNotNull('user_id')->delete();
        });
    }

    public function submitters(Activity $a): array
    {
        return $a->attempts()->whereIn('status', [AttemptStatus::Submitted, AttemptStatus::Graded])->distinct()->pluck('user_id')->all();
    }

    /**
     * "90 minutes" and "2 days" are kept as seconds.
     *
     * @param  array<string, mixed>  $settings
     */
    private function join(array $settings, string $field, int $most = self::LONGEST_WAIT): ?int
    {
        $seconds = filled($settings[$field]) ? (int) $settings[$field] * self::UNITS[$settings["{$field}_unit"]] : null;

        if ($seconds > $most) {
            throw ValidationException::withMessages(["settings.{$field}" => __('Use :days days or less.', ['days' => intdiv($most, 86400)])]);
        }

        return $seconds;
    }

    /** @return array<string, string> the biggest unit that fits exactly */
    private function split(string $field, ?int $seconds): array
    {
        if ($seconds === null) {
            return [$field => ''];
        }

        $unit = collect(self::UNITS)->reverse()->search(fn (int $size) => $seconds % $size === 0) ?: 'minutes';

        return [$field => (string) intdiv($seconds, self::UNITS[$unit]), "{$field}_unit" => $unit];
    }

    /**
     * Nothing of an attempt can show in a column that hides the attempt itself, except marks and the overall message.
     *
     * @param  array<string, mixed>  $settings
     * @return array<string, array<string, bool>>
     */
    private function review(array $settings): array
    {
        $grid = [];

        foreach (ReviewOptions::WHEN as $when) {
            foreach (ReviewOptions::WHAT as $what) {
                $needsAttempt = in_array($what, ['correct', 'specific', 'general', 'answer'], true);

                $grid[$when][$what] = (bool) ($settings['review'][$when][$what] ?? false)
                    && (! $needsAttempt || (bool) ($settings['review'][$when]['attempt'] ?? false));
            }
        }

        return $grid;
    }

    /**
     * @param  array<string, mixed>  $settings
     * @return list<array{min_percent: float|int, text: string}>
     */
    private function bands(array $settings): array
    {
        $texts = $settings['band_texts'];
        $last = collect($texts)->filter(fn ($text) => filled($text))->keys()->max();
        $bands = [];
        $above = 100.0;

        for ($row = 0; $last !== null && $row <= $last; $row++) {
            $bound = trim((string) ($settings['band_bounds'][$row] ?? ''));
            $percent = match (true) {
                $row === $last => 0.0,
                str_ends_with($bound, '%') => (float) $bound,
                $bound !== '' => (float) $bound / (float) $settings['max_points'] * 100,
                default => null,
            };

            if ($percent === null || ($row < $last && ($percent <= 0 || $percent >= $above))) {
                throw ValidationException::withMessages(["settings.band_bounds.{$row}" => __('Enter a boundary between 0% and the one above it.')]);
            }

            $bands[] = ['min_percent' => $above = round($percent, 2), 'text' => (string) ($texts[$row] ?? '')];
        }

        return $bands;
    }
}
