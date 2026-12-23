<?php

namespace App\Quizzes\Authoring;

use App\Models\Activity;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\QuestionVersion;
use App\Models\QuizFeedbackBand;
use App\Models\QuizSection;
use App\Models\QuizSlot;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** The only writer of what a quiz contains: sections, pages and slots. Changes reach new attempts only. */
class QuizContents
{
    public const MOST_RANDOM = 100;

    /**
     * Adds bank questions at the end of a page, or at the very end when no page is given.
     *
     * @param  iterable<Question>  $questions  of the same course, with latestVersion
     */
    public static function add(Activity $quiz, iterable $questions, ?int $page = null): void
    {
        $rows = [];

        foreach ($questions as $question) {
            $rows[] = [
                'question_id' => $question->id,
                'mark' => $question->latestVersion->type->value === 'description' ? 0 : $question->latestVersion->default_mark,
            ];
        }

        self::insert($quiz, $rows, $page);
    }

    /** @param  array<int, string>  $tags */
    public static function addRandom(Activity $quiz, QuestionCategory $category, bool $subcategories, array $tags, int $count, ?int $page = null): void
    {
        self::insert($quiz, array_fill(0, $count, [
            'question_id' => null,
            'random_category_id' => $category->id,
            'random_subcategories' => $subcategories,
            'random_tags' => $tags === [] ? null : array_values($tags),
            'mark' => 1,
        ]), $page);
    }

    /** @param  array<int, int>  $slotIds  Slots of another quiz are ignored. */
    public static function remove(Activity $quiz, array $slotIds): void
    {
        DB::transaction(function () use ($quiz, $slotIds) {
            $quiz->slots()->whereIn('id', $slotIds)->delete();
            self::tidy($quiz);
        });
    }

    /** Puts a slot directly before or after another one, in its section and on its page. */
    public static function place(Activity $quiz, QuizSlot $slot, QuizSlot $beside, bool $before = false): void
    {
        DB::transaction(function () use ($quiz, $slot, $beside, $before) {
            $slots = $quiz->slots()->get()->reject(fn (QuizSlot $other) => $other->is($slot))->values();
            $at = $slots->search(fn (QuizSlot $other) => $other->is($beside));

            $slot->fill(['section_id' => $beside->section_id, 'page' => $beside->page]);
            $slots->splice($before ? $at : $at + 1, 0, [$slot]);
            self::write($quiz, $slots);
        });
    }

    /** Adds or removes the page break before this slot. */
    public static function toggleBreak(Activity $quiz, QuizSlot $slot): void
    {
        DB::transaction(function () use ($quiz, $slot) {
            $slots = $quiz->slots()->get();
            $before = $slots->last(fn (QuizSlot $other) => $other->position < $slot->position);

            if ($before === null) {
                return;
            }

            $by = $before->page === $slot->page ? 1 : -1;
            $slots->where('position', '>=', $slot->position)->each(fn (QuizSlot $later) => $later->page += $by);
            self::write($quiz, $slots);
        });
    }

    /** Spreads the questions over pages again. 0 = everything on one page. */
    public static function repaginate(Activity $quiz, int $perPage): void
    {
        DB::transaction(function () use ($quiz, $perPage) {
            $quiz->quiz->update(['questions_per_page' => $perPage]);

            $slots = $quiz->slots()->get();
            // Counted from the start of each section, because a section starts on a new page.
            $slots->groupBy('section_id')->each(fn (Collection $mine) => $mine->values()
                ->each(fn (QuizSlot $slot, int $index) => $slot->page = $perPage === 0 ? 1 : intdiv($index, $perPage) + 1));
            self::write($quiz, $slots);
        });
    }

    /** A new section that starts with this slot, on a new page. */
    public static function addSection(Activity $quiz, QuizSlot $first, string $heading): void
    {
        DB::transaction(function () use ($quiz, $first, $heading) {
            $before = $quiz->slots()->where('position', '<', $first->position)->get()->last();

            if ($before === null || $before->section_id !== $first->section_id) {
                throw ValidationException::withMessages(['heading' => __('A section already starts at this question.')]);
            }

            $quiz->quiz->sections()->where('position', '>', $first->section->position)->increment('position');
            $section = $quiz->quiz->sections()->create(['heading' => $heading, 'position' => $first->section->position + 1]);
            $quiz->slots()->where('section_id', $first->section_id)->where('position', '>=', $first->position)->update(['section_id' => $section->id]);

            if ($before->page === $first->page) {
                self::toggleBreak($quiz, $first->refresh());
            }
        });
    }

    /** Removes a heading. Its questions join the section above. The first section always stays. */
    public static function removeSection(Activity $quiz, QuizSection $section): void
    {
        DB::transaction(function () use ($quiz, $section) {
            $above = $quiz->quiz->sections()->where('position', '<', $section->position)->get()->last();

            if ($above === null) {
                throw ValidationException::withMessages(['heading' => __('The first section cannot be removed.')]);
            }

            $quiz->slots()->where('section_id', $section->id)->update(['section_id' => $above->id]);
            $section->delete();
            self::tidy($quiz);
        });
    }

    /** Copies everything a quiz contains into a quiz that has nothing yet. */
    public static function copy(Activity $from, Activity $to): void
    {
        DB::transaction(function () use ($from, $to) {
            $to->quiz->sections()->delete();
            $sameCourse = $from->course_id === $to->course_id;
            $copies = [];

            foreach ($from->quiz->sections()->with(['slots.question.versions', 'slots.randomCategory'])->get() as $section) {
                $newSection = $to->quiz->sections()->create($section->only('heading', 'position', 'shuffle'));

                foreach ($section->slots as $slot) {
                    $new = $slot->replicate();
                    $new->fill(['activity_id' => $to->id, 'section_id' => $newSection->id]);

                    if (! $sameCourse && $slot->isRandom()) {
                        self::copyCategory($slot, $new, $to, $copies);
                    } elseif (! $sameCourse) {
                        $version = $slot->currentVersion();
                        $new->fill(['question_id' => self::copyQuestion($slot->question, $version, $to, $copies)->id, 'version' => null]);
                    }

                    $new->save();
                }
            }

            $to->quiz->feedbackBands()->delete();
            $from->quiz->feedbackBands->each(fn (QuizFeedbackBand $band) => $to->quiz->feedbackBands()->create($band->only('min_percent', 'text')));
        });
    }

    /** @param  array<string, Question>  $copies */
    private static function copyQuestion(Question $question, QuestionVersion $version, Activity $to, array &$copies): Question
    {
        return $copies["{$question->id}.{$version->number}"] ??= Bank::duplicate($question, null, self::categoryLike($question->category, $to), $version);
    }

    /**
     * A random slot in another course draws from a copy of its category.
     *
     * @param  array<string, Question>  $copies
     */
    private static function copyCategory(QuizSlot $slot, QuizSlot $new, Activity $to, array &$copies): void
    {
        $new->fill(['random_category_id' => self::categoryLike($slot->randomCategory, $to)->id]);

        $questions = Bank::drawable($slot->randomCategory->course_id, $slot->random_category_id, $slot->random_subcategories, $slot->random_tags ?? [])
            ->with('latestVersion', 'category')->get();

        foreach ($questions as $question) {
            self::copyQuestion($question, $question->latestVersion, $to, $copies);
        }

        // Copies of subcategories sit next to it, so everything lands in this one category's reach.
        if ($slot->random_subcategories) {
            QuestionCategory::where('course_id', $to->course_id)->whereNull('parent_id')->whereKeyNot($new->random_category_id)
                ->whereIn('name', $questions->pluck('category.name')->unique())->update(['parent_id' => $new->random_category_id]);
        }
    }

    private static function categoryLike(QuestionCategory $category, Activity $to): QuestionCategory
    {
        return QuestionCategory::firstOrCreate(['course_id' => $to->course_id, 'name' => $category->name], ['info' => $category->info]);
    }

    /** @param  list<array<string, mixed>>  $rows */
    private static function insert(Activity $quiz, array $rows, ?int $page): void
    {
        DB::transaction(function () use ($quiz, $rows, $page) {
            $slots = $quiz->slots()->get();
            $after = $page === null ? $slots->last() : $slots->last(fn (QuizSlot $slot) => $slot->page <= $page);
            $section = $after->section_id ?? $quiz->quiz->sections()->value('id');
            $at = $after === null ? 0 : $slots->search(fn (QuizSlot $slot) => $slot->is($after)) + 1;
            $perPage = $quiz->quiz->questions_per_page;
            $current = $after->page ?? 1;
            $onPage = $slots->where('page', $current)->count();
            $new = [];

            foreach ($rows as $row) {
                // Added to a chosen page they stay on it. Added at the end they fill pages as the quiz settings say.
                if ($page === null && $perPage > 0 && $onPage >= $perPage) {
                    $current++;
                    $onPage = 0;
                }

                $new[] = new QuizSlot([...$row, 'activity_id' => $quiz->id, 'section_id' => $section, 'page' => $current]);
                $onPage++;
            }

            $slots->splice($at, 0, $new);
            self::write($quiz, $slots);
        });
    }

    /** Numbers slots and pages again without holes. */
    private static function tidy(Activity $quiz): void
    {
        self::write($quiz, $quiz->slots()->get());
    }

    /**
     * Saves the slots in this order. Pages count up from 1 without holes, and a section always starts on a new page.
     *
     * @param  Collection<int, QuizSlot>  $slots
     */
    private static function write(Activity $quiz, Collection $slots): void
    {
        $page = 0;
        $before = null;

        foreach ($slots->values() as $index => $slot) {
            $was = $slot->page;

            if ($before === null || $was !== $before['page'] || $slot->section_id !== $before['section']) {
                $page++;
            }

            $before = ['page' => $was, 'section' => $slot->section_id];
            $slot->fill(['position' => $index + 1, 'page' => $page])->save();
        }

        $quiz->unsetRelation('slots');
    }
}
