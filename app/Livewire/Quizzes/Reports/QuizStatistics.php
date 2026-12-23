<?php

namespace App\Livewire\Quizzes\Reports;

use App\Enums\AttemptStatus;
use App\Enums\QuestionType;
use App\Groups\Groups;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\QuizSlot;
use App\People\Download;
use App\Quizzes\AnswerMarker;
use App\Quizzes\AttemptQuestions;
use App\Quizzes\Reports\Statistics;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Url;
use Livewire\Component;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Results > Statistics: how the quiz and each of its questions worked. */
class QuizStatistics extends Component
{
    use ReportPage;

    /** Which attempts of each student count: highest, all, first or last. */
    #[Url(except: 'highest')]
    public string $from = 'highest';

    public function downloadTable(string $format): StreamedResponse
    {
        Download::start('quiz_statistics.downloaded', $this->activity, $this->activity->course);

        $columns = [
            'number' => __('Question'), 'type' => __('Type'), 'name' => __('Question name'), 'attempts' => __('Attempts'),
            'facility' => __('Facility index %'), 'deviation' => __('Standard deviation %'), 'guess' => __('Random guess score %'),
            'intended' => __('Intended weight %'), 'effective' => __('Effective weight %'),
            'discrimination' => __('Discrimination index %'), 'efficiency' => __('Discriminative efficiency %'),
        ];

        return Download::table($format, $this->activity->title.' '.__('Statistics'), array_values($columns), $this->work()['rows']->map(
            fn (array $row) => array_map(fn (string $column) => is_float($row[$column]) ? round($row[$column], 2) : $row[$column], array_keys($columns)),
        ));
    }

    public function render(): View
    {
        return $this->framed(view('livewire.quizzes.reports.statistics', $this->work()), __('Statistics'));
    }

    /**
     * shortcut: works everything out on each visit; keep the result for a few minutes when a quiz has thousands of attempts.
     *
     * @return array{used: int, counts: array<string, int>, averages: array<string, ?float>, spread: array<string, ?float>, rows: Collection<int, array<string, mixed>>}
     */
    private function work(): array
    {
        $graded = Groups::limit(QuizAttempt::where('activity_id', $this->activity->id), Auth::user(), $this->activity, $this->chosenGroup($this->activity))
            ->where('status', AttemptStatus::Graded);
        /** @var \Illuminate\Database\Eloquent\Collection<int, QuizAttempt> $attempts */
        $attempts = $graded->clone()
            ->withSum('answers', 'points')->withSum('answers', 'max_points')
            ->orderBy('number')->get()
            ->where('answers_sum_max_points', '>', 0)
            ->each(fn (QuizAttempt $attempt) => $attempt->share = 100 * $attempt->answers_sum_points / $attempt->answers_sum_max_points);

        $byStudent = $attempts->groupBy('user_id');
        $sets = [
            'first' => $byStudent->map->first(),
            'all' => $attempts,
            'last' => $byStudent->map->last(),
            'highest' => $byStudent->map(fn (Collection $own) => $own->sortByDesc('share')->first()),
        ];
        $used = ($sets[$this->from] ?? $sets['highest'])->values();
        $shares = $used->pluck('share')->all();

        // A database takes a limited number of ids in one question, so ask for every graded attempt and keep the chosen ones here.
        $chosen = $used->pluck('id')->flip();
        $points = QuizAnswer::whereIn('quiz_attempt_id', $graded->select('id'))->toBase()->get(['quiz_attempt_id', 'slot', 'points'])
            ->filter(fn (object $row) => $chosen->has($row->quiz_attempt_id))
            ->groupBy('slot')->map(fn (Collection $rows) => $rows->pluck('points', 'quiz_attempt_id'));
        $questions = $this->questions();
        $most = $questions->map(fn (array $question) => $question['max'])->all();

        // By question, in the same order of attempts. A question that was not in an attempt earned nothing there.
        $scores = $questions->map(fn (array $question, int $slot) => $used
            ->map(fn (QuizAttempt $attempt) => (float) ($points[$slot][$attempt->id] ?? 0))->all())->all();
        $totals = $used->keys()->map(fn (int $index) => array_sum(array_column($scores, $index)))->all();
        $reliability = Statistics::reliability($scores, $totals);
        $figures = $used->isEmpty() ? [] : Statistics::questions($scores, $most);
        $guesses = $this->guesses();

        if ($reliability['standard_error'] !== null) {
            $reliability['standard_error'] *= 100 / array_sum($most);
        }

        return [
            'used' => $used->count(),
            'counts' => ['first' => $byStudent->count(), 'all' => $attempts->count()],
            'averages' => array_map(fn (Collection $set) => $set->isEmpty() ? null : (float) $set->avg('share'), $sets),
            'spread' => [
                'median' => Statistics::median($shares),
                'deviation' => Statistics::deviation($shares),
                'skewness' => Statistics::skewness($shares),
                'kurtosis' => Statistics::kurtosis($shares),
                ...$reliability,
            ],
            'rows' => $questions->map(fn (array $question, int $slot) => [
                'number' => $question['number'],
                'type' => $question['type'] ? QuestionType::from($question['type'])->label() : __('Random question'),
                'name' => $question['name'],
                'attempts' => count($points[$slot] ?? []),
                'guess' => $guesses[$slot] ?? null,
                ...($figures[$slot] ?? array_fill_keys(['facility', 'deviation', 'intended', 'effective', 'discrimination', 'efficiency'], null)),
            ])->values(),
        ];
    }

    /**
     * What picking an answer blindly earns, in percent, for the types where that can be worked out.
     *
     * @return Collection<int, ?float> by place in the quiz
     */
    private function guesses(): Collection
    {
        return $this->activity->quiz->slots()->with('question.versions')->get()->mapWithKeys(function (QuizSlot $slot) {
            if (! $version = $slot->currentVersion()) {
                return [$slot->position => null];
            }

            ['question' => $question, 'answer_key' => $key] = AttemptQuestions::snapshot($version);

            return [$slot->position => match ($question['type']) {
                'single_choice', 'true_false' => 100 * (float) collect($question['options'])
                    ->avg(fn (array $option) => AnswerMarker::fraction($question, $key, ['selected' => [$option['id']]])),
                'matching' => 100 / max(1, count($question['options'])),
                default => null,
            }];
        });
    }
}
