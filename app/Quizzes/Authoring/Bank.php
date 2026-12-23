<?php

namespace App\Quizzes\Authoring;

use App\Models\Course;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\QuestionTag;
use App\Models\QuestionVersion;
use App\Models\QuizSlot;
use App\Models\User;
use App\Support\Text;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** The only writer of a course's question bank. */
class Bank
{
    /**
     * Saves a question as a new version. Attempts already started keep the version they froze.
     *
     * @param  Question|null  $question  null = a new question
     * @param  array<string, mixed>  $version  type, name, text, default_mark, general_feedback, content, answer_key
     * @param  array<string, mixed>  $attributes  status, id_number
     */
    public static function save(?Question $question, QuestionCategory $category, User $by, array $version, array $attributes = []): Question
    {
        return DB::transaction(function () use ($question, $category, $by, $version, $attributes) {
            $question ??= new Question(['created_by' => $by->id]);
            $question->fill([...$attributes, 'category_id' => $category->id, 'type' => $version['type']])->save();

            $question->versions()->create([
                ...$version,
                'number' => (int) $question->versions()->max('number') + 1,
                'created_by' => $by->id,
            ]);
            $question->touch();

            return $question->unsetRelations();
        });
    }

    /** A copy of the latest version, in the same category unless another is given. */
    public static function duplicate(Question $question, ?User $by, ?QuestionCategory $into = null, ?QuestionVersion $version = null): Question
    {
        return DB::transaction(function () use ($question, $by, $into, $version) {
            $copy = $question->replicate(['deleted_at']);
            $copy->fill(['created_by' => $by?->id, 'category_id' => $into->id ?? $question->category_id])->save();

            $first = ($version ?? $question->latestVersion)->replicate();
            $first->fill([
                'question_id' => $copy->id,
                'number' => 1,
                'created_by' => $by?->id,
                'name' => $into === null ? Str::limit($first->name, 240).' '.__('(copy)') : $first->name,
            ])->save();

            self::tag($copy, $question->tags()->pluck('tag')->all());

            return $copy;
        });
    }

    /** @param  array<int, string>  $tags */
    public static function tag(Question $question, array $tags): void
    {
        $tags = collect($tags)
            ->map(fn (string $tag) => Str::limit(Str::lower(Str::squish($tag)), 60, ''))
            ->filter()->unique()->values();

        DB::transaction(function () use ($question, $tags) {
            $question->tags()->whereNotIn('tag', $tags)->delete();
            $tags->diff($question->tags()->pluck('tag'))->each(fn (string $tag) => $question->tags()->create(['tag' => $tag]));
        });
    }

    /** @return Collection<int, string> every tag in use in this course */
    public static function tags(Course $course): Collection
    {
        return QuestionTag::whereIn('question_id', self::questions($course)->select('questions.id'))->distinct()->orderBy('tag')->pluck('tag');
    }

    /** @return Builder<Question> every question in the bank of this course */
    public static function questions(Course $course): Builder
    {
        return Question::whereIn('category_id', QuestionCategory::where('course_id', $course->id)->select('id'));
    }

    /**
     * Finds words in the name or text of the latest version.
     *
     * @param  Builder<Question>  $query
     */
    public static function search(Builder $query, string $words): void
    {
        $words = Str::limit(trim($words), 100, '');

        if ($words !== '') {
            $query->whereHas('latestVersion', fn (Builder $version) => $version->where(
                fn (Builder $either) => Text::contains($either, 'name', $words)->orWhere(fn (Builder $text) => Text::contains($text, 'text', $words))));
        }
    }

    /**
     * Every category of the course as an indented list: parents directly before their children.
     *
     * @return Collection<int, QuestionCategory> each with depth and questions_count
     */
    public static function tree(Course $course): Collection
    {
        QuestionCategory::defaultFor($course);

        $byParent = QuestionCategory::where('course_id', $course->id)
            ->withCount('questions')->orderBy('position')->orderBy('name')->orderBy('id')->get()
            ->groupBy(fn (QuestionCategory $category) => (int) $category->parent_id);

        $list = collect();
        $add = function (int $parent, int $depth) use (&$add, $byParent, $list) {
            foreach ($byParent[$parent] ?? [] as $category) {
                $list->push($category->setAttribute('depth', $depth));
                $add($category->id, $depth + 1);
            }
        };
        $add(0, 0);

        return $list;
    }

    /** @return list<int> the category and everything below it */
    public static function withChildren(int $courseId, int $categoryId): array
    {
        $parents = QuestionCategory::where('course_id', $courseId)->pluck('parent_id', 'id');
        $ids = [$categoryId];

        for ($i = 0; $i < count($ids); $i++) {
            array_push($ids, ...$parents->filter(fn (?int $parent) => $parent === $ids[$i])->keys()->all());
        }

        return $ids;
    }

    /** Questions, and random slots that draw from it, move to the target. Subcategories move up one level. */
    public static function deleteCategory(QuestionCategory $category, QuestionCategory $target): void
    {
        DB::transaction(function () use ($category, $target) {
            Question::withTrashed()->where('category_id', $category->id)->update(['category_id' => $target->id]);
            QuizSlot::where('random_category_id', $category->id)->update(['random_category_id' => $target->id]);
            QuestionCategory::where('parent_id', $category->id)->update(['parent_id' => $category->parent_id]);
            $category->delete();
        });
    }

    /**
     * Ready questions a random slot may draw. A description is not a question, so it is never drawn.
     *
     * @param  array<int, string>  $tags  a question needs all of them
     * @return Builder<Question>
     */
    public static function drawable(int $courseId, ?int $categoryId, bool $subcategories, array $tags = []): Builder
    {
        $query = Question::query()
            ->where('status', 'ready')
            ->where('type', '!=', 'description')
            ->whereIn('category_id', $subcategories && $categoryId !== null ? self::withChildren($courseId, $categoryId) : [$categoryId]);

        foreach ($tags as $tag) {
            $query->whereHas('tags', fn (Builder $tags) => $tags->where('tag', $tag));
        }

        return $query;
    }
}
