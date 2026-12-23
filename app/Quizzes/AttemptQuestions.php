<?php

namespace App\Quizzes;

use App\Models\Activity;
use App\Models\Question;
use App\Models\QuestionVersion;
use App\Models\QuizAnswer;
use App\Models\QuizSlot;
use App\Models\User;
use App\Quizzes\Authoring\Bank;
use App\Quizzes\Authoring\Formula;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;

/** Turns the slots of a quiz into the questions of one attempt. */
class AttemptQuestions
{
    /**
     * Rows for $attempt->answers()->createMany(). Draws random slots, shuffles inside sections and freezes each question.
     * A student gets random questions they have not had before while there are any.
     *
     * @return list<array<string, mixed>>
     */
    public static function draw(Activity $activity, ?User $user = null): array
    {
        $quiz = $activity->quiz;
        $slots = self::slots($activity);
        $versions = self::pick($activity, $slots, $user);
        $rows = [];

        foreach ($quiz->sections()->get() as $section) {
            $mine = $slots->where('section_id', $section->id)->filter(fn (QuizSlot $slot) => isset($versions[$slot->id]))->values();
            // Shuffling changes which question sits where, not how many are on each page.
            $pages = $mine->pluck('page')->all();

            foreach (($section->shuffle ? $mine->shuffle() : $mine)->values() as $index => $slot) {
                $version = $versions[$slot->id];

                $rows[] = [
                    'question_id' => $version->question_id,
                    'slot' => $slot->position,
                    'position' => count($rows) + 1,
                    'page' => $pages[$index],
                    'heading' => $index === 0 ? $section->heading : null,
                    'max_points' => $version->type->value === 'description' ? 0 : $slot->mark,
                    ...self::snapshot($version, $quiz->shuffle_within),
                ];
            }
        }

        return $rows;
    }

    /** Why an attempt cannot start, in words for staff and students. Null when it can. */
    public static function problem(Activity $activity): ?string
    {
        $slots = self::slots($activity);

        return match (true) {
            $slots->isEmpty() => __('This quiz has no questions yet.'),
            count(self::pick($activity, $slots, null)) < $slots->count() => __('This quiz asks for more random questions than its question bank category has.'),
            default => null,
        };
    }

    /**
     * Freezes one version of a question: what the student sees, and the key kept apart from it.
     *
     * @return array{question: array<string, mixed>, answer_key: array<string, mixed>}
     */
    public static function snapshot(QuestionVersion $version, bool $shuffle = false): array
    {
        $content = $version->content ?? [];
        $key = $version->answer_key ?? [];
        $type = $version->type->value;
        $prompt = $version->text;
        $shuffle = $shuffle && ($content['shuffle'] ?? false);

        switch ($type) {
            case 'single_choice':
            case 'multiple_choice':
                $content['options'] = $shuffle ? Arr::shuffle($content['options'] ?? []) : ($content['options'] ?? []);
                break;

            case 'matching':
                $content['stems'] = $shuffle ? Arr::shuffle($content['stems']) : $content['stems'];
                $content['options'] = Arr::shuffle($content['options']); // in writing order the menu would give the answers away
                break;

            case 'ordering':
                // Never the right order by chance: a list nobody moved counts as not answered.
                do {
                    $content['items'] = Arr::shuffle($content['items']);
                } while (count($content['items']) > 1 && array_column($content['items'], 'id') === ($key['order'] ?? null));
                break;

            case 'gap_select':
                [$prompt, $content, $key] = self::numberGaps($prompt, $content, $key);
                break;

            case 'cloze':
                // The written text holds the answers, so only the prepared one may be shown.
                $prompt = $content['prompt'];
                unset($content['prompt']);
                break;

            case 'calculated':
                $type = 'numeric';
                [$prompt, $content, $key] = Formula::draw($prompt, $content, $key);
                break;
        }

        unset($content['shuffle']);

        return [
            'question' => ['type' => $type, 'prompt' => $prompt, ...$content],
            'answer_key' => [...$key, 'explanation' => $version->general_feedback],
        ];
    }

    /** @return Collection<int, QuizSlot> */
    private static function slots(Activity $activity): Collection
    {
        return $activity->quiz->slots()->with('question.versions')->get()
            // latestVersion is the first of versions, which are already here.
            ->each(fn (QuizSlot $slot) => $slot->question?->setRelation('latestVersion', $slot->question->versions->first()));
    }

    /**
     * @param  Collection<int, QuizSlot>  $slots
     * @return array<int, QuestionVersion> by slot id; a random slot with nothing left to draw is missing
     */
    private static function pick(Activity $activity, Collection $slots, ?User $user): array
    {
        $picked = [];

        foreach ($slots->reject->isRandom() as $slot) {
            if ($version = $slot->currentVersion()) {
                $picked[$slot->id] = $version;
            }
        }

        $random = $slots->filter->isRandom();

        if ($random->isEmpty()) {
            return $picked;
        }

        $used = array_values(array_map(fn (QuestionVersion $version) => $version->question_id, $picked));
        $seen = $user === null ? [] : QuizAnswer::whereHas('attempt', fn ($attempt) => $attempt
            ->where('activity_id', $activity->id)->where('user_id', $user->id))->distinct()->pluck('question_id')->all();
        $pools = [];
        $drawn = [];

        foreach ($random as $slot) {
            $pool = serialize([$slot->random_category_id, $slot->random_subcategories, $slot->random_tags]);
            $pools[$pool] ??= Bank::drawable($activity->course_id, $slot->random_category_id, $slot->random_subcategories, $slot->random_tags ?? [])
                ->pluck('questions.id')->shuffle()
                ->sortBy(fn (int $id) => in_array($id, $seen, true))->values()->all();

            $id = Arr::first($pools[$pool], fn (int $id) => ! in_array($id, $used, true));

            if ($id !== null) {
                $used[] = $drawn[$slot->id] = $id;
            }
        }

        $questions = Question::with('latestVersion')->findMany($drawn)->keyBy('id');

        return $picked + array_map(fn (int $id) => $questions[$id]->latestVersion, $drawn);
    }

    /**
     * In the bank [[2]] means "choice 2 belongs here". The student gets gaps numbered 1, 2, 3 instead, which give nothing away.
     *
     * @param  array<string, mixed>  $content
     * @param  array<string, mixed>  $key
     * @return array{0: string, 1: array<string, mixed>, 2: array<string, mixed>}
     */
    private static function numberGaps(string $prompt, array $content, array $key): array
    {
        $choices = $content['choices'];
        $gaps = [];
        $keys = [];

        $prompt = preg_replace_callback('/\[\[(\d+)\]\]/', function (array $match) use ($choices, &$gaps, &$keys) {
            $right = $choices[(int) $match[1] - 1] ?? null;

            if ($right === null) {
                return $match[0];
            }

            $id = (string) (count($gaps) + 1);
            $options = array_map(
                fn (array $choice) => Arr::only($choice, ['id', 'text']),
                array_values(array_filter($choices, fn (array $choice) => $choice['group'] === $right['group'])),
            );
            // Always mixed: in writing order the place of the right word is the number of the gap.
            $gaps[] = ['id' => $id, 'kind' => 'select', 'options' => Arr::shuffle($options)];
            $keys[$id] = ['type' => 'single_choice', 'correct' => [$right['id']]];

            return "[[{$id}]]";
        }, $prompt);

        return [$prompt, [...Arr::except($content, ['choices']), 'gaps' => $gaps], [...$key, 'gaps' => $keys]];
    }
}
