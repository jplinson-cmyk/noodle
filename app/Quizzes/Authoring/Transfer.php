<?php

namespace App\Quizzes\Authoring;

use App\Audit\Audit;
use App\Enums\QuestionType;
use App\Models\Course;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\User;
use App\Quizzes\Formats\Aiken;
use App\Quizzes\Formats\Gift;
use App\Quizzes\Formats\MoodleXml;
use App\Support\Text;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;

/** Moves questions between the bank and files. */
class Transfer
{
    public const FORMATS = ['aiken' => Aiken::class, 'gift' => Gift::class, 'xml' => MoodleXml::class];

    /**
     * Every question goes through the same checks as the editor.
     *
     * @param  bool  $fileCategories  put questions in the categories the file names, under $into
     * @param  bool  $nearest  a grade that is not in the list becomes the nearest one that is
     * @param  bool  $allOrNothing  one bad question stops everything
     * @return array{names: list<string>, problems: list<string>}
     */
    public static function import(string $format, string $text, QuestionCategory $into, User $by, bool $fileCategories, bool $nearest, bool $allOrNothing): array
    {
        $text = Text::ofFile($text);
        $ready = $problems = [];

        try {
            $questions = (self::FORMATS[$format])::read($text);
        } catch (InvalidArgumentException $e) {
            return ['names' => [], 'problems' => [$e->getMessage()]];
        }

        foreach ($questions as $question) {
            if (is_string($question)) {
                $problems[] = $question;

                continue;
            }

            try {
                $ready[] = [...$question, 'version' => self::version($question, $nearest)];
            } catch (ValidationException $e) {
                $problems[] = Str::limit($question['form']['name'], 60).': '.collect($e->errors())->flatten()->unique()->take(2)->implode(' ');
            }
        }

        if ($questions === []) {
            $problems[] = __('No questions were found in this file.');
        }

        if ($ready === [] || ($allOrNothing && $problems !== [])) {
            return ['names' => [], 'problems' => $problems];
        }

        DB::transaction(function () use ($ready, $into, $by, $fileCategories) {
            $places = [];

            foreach ($ready as $question) {
                $path = $fileCategories ? ($question['category'] ?? []) : [];
                $place = $places[serialize($path)] ??= self::categoryAt($into, $path);
                Bank::tag(
                    Bank::save(null, $place, $by, $question['version'], ['id_number' => $question['id_number'] ?? null]),
                    $question['tags'] ?? [],
                );
            }

            Audit::log('questions.imported', $into->course, $into->course, ['count' => count($ready)]);
        });

        return ['names' => array_map(fn (array $question) => $question['version']['name'], $ready), 'problems' => $problems];
    }

    /** @return array{text: string, count: int, left_out: int} */
    public static function export(string $format, Course $course, QuestionCategory $category, bool $subcategories, bool $writeCategories): array
    {
        $tree = Bank::tree($course)->keyBy('id');
        $types = match ($format) {
            'aiken' => ['single_choice'],
            'gift' => ['single_choice', 'multiple_choice', 'true_false', 'short_answer', 'numeric', 'essay', 'matching', 'description'],
            default => array_diff(array_column(QuestionType::cases(), 'value'), ['calculated']),
        };

        $questions = Bank::questions($course)
            ->whereIn('category_id', $subcategories ? Bank::withChildren($course->id, $category->id) : [$category->id])
            ->with('latestVersion', 'tags')->orderBy('category_id')->orderBy('id')->get();
        $fitting = $questions->filter(fn (Question $question) => in_array($question->type->value, $types, true));

        $text = (self::FORMATS[$format])::write($questions->map(fn (Question $question) => [
            'type' => $question->type->value,
            'form' => QuestionFields::load($question->latestVersion),
            'category' => $writeCategories ? self::path($tree, $question->category_id) : null,
            'tags' => $question->tags->pluck('tag')->all(),
            'id_number' => $question->id_number,
        ]));

        return ['text' => $text, 'count' => $fitting->count(), 'left_out' => $questions->count() - $fitting->count()];
    }

    /**
     * @param  array<string, mixed>  $question
     * @return array<string, mixed>
     *
     * @throws ValidationException
     */
    private static function version(array $question, bool $nearest): array
    {
        $type = QuestionType::from($question['type']);
        $form = [...QuestionFields::blank($type), ...$question['form'], ...($type->isChoice() ? ['multiple' => $type === QuestionType::MultipleChoice] : [])];

        foreach (['choices', 'answers'] as $list) {
            foreach ($form[$list] ?? [] as $index => $row) {
                $grade = QuestionFields::closest((float) $row['fraction']);
                // 33.333 in a file is the 33.33333 of the list.
                $form[$list][$index]['fraction'] = QuestionFields::number($nearest || abs($grade - (float) $row['fraction']) < 0.01 ? $grade : $row['fraction']);

                if ($list === 'choices') {
                    $form[$list][$index]['id'] ??= QuestionFields::newId();
                }
            }
        }

        $rules = Arr::prependKeysWith(QuestionFields::rules($type), 'form.');
        Validator::make(['form' => $form], $rules, QuestionFields::messages())->validate();

        return QuestionFields::toVersion($type, $form);
    }

    /** @param  list<string>  $path */
    private static function categoryAt(QuestionCategory $into, array $path): QuestionCategory
    {
        foreach ($path as $name) {
            // An export of this category starts with its own name.
            $into = $name === $into->name ? $into : QuestionCategory::firstOrCreate(['course_id' => $into->course_id, 'parent_id' => $into->id, 'name' => $name]);
        }

        return $into;
    }

    /**
     * @param  Collection<int, QuestionCategory>  $tree
     * @return list<string> from the top down
     */
    private static function path(Collection $tree, int $id): array
    {
        $names = [];

        for ($category = $tree[$id]; $category !== null; $category = $tree[$category->parent_id] ?? null) {
            array_unshift($names, $category->name);
        }

        return $names;
    }
}
