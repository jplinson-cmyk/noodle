<?php

namespace App\Backups;

use App\Support\Modules;
use App\Support\Text;
use BackedEnum;
use DateTimeImmutable;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * What belongs to a course, and what a value from a backup file has to look like.
 *
 * Columns and foreign keys are read from the database, so a new column needs no change here. A new table does:
 * tests/Feature/AdminCourses/BackupTest names every table that is in neither list.
 */
final class Tables
{
    /** table => [table its rows hang on, column]. Parents come first. */
    public const array CONTENT = [
        'courses' => null,
        'groupings' => ['courses', 'course_id'],
        'groups' => ['courses', 'course_id'],
        'grouping_groups' => ['groupings', 'grouping_id'],
        'scales' => ['courses', 'course_id'],
        'sections' => ['courses', 'course_id'],
        'activities' => ['sections', 'section_id'],
        'grade_categories' => ['courses', 'course_id'],
        'grade_items' => ['courses', 'course_id'],
        'grade_letters' => ['courses', 'course_id'],
        'outcomes' => ['courses', 'course_id'],
        'activity_outcome' => ['activities', 'activity_id'],
        'calendar_events' => ['courses', 'course_id'],
        'pages' => ['activities', 'activity_id'],
        'links' => ['activities', 'activity_id'],
        'file_resources' => ['activities', 'activity_id'],
        'folders' => ['activities', 'activity_id'],
        'books' => ['activities', 'activity_id'],
        'book_chapters' => ['activities', 'activity_id'],
        'choices' => ['activities', 'activity_id'],
        'choice_options' => ['activities', 'activity_id'],
        'assignments' => ['activities', 'activity_id'],
        'grading_forms' => ['activities', 'activity_id'],
        'grading_criteria' => ['grading_forms', 'grading_form_id'],
        'grading_levels' => ['grading_criteria', 'grading_criterion_id'],
        'grading_comments' => ['grading_forms', 'grading_form_id'],
        'question_categories' => ['courses', 'course_id'],
        'questions' => ['question_categories', 'category_id'],
        'question_versions' => ['questions', 'question_id'],
        'question_tags' => ['questions', 'question_id'],
        'quizzes' => ['activities', 'activity_id'],
        'quiz_sections' => ['activities', 'activity_id'],
        'quiz_slots' => ['activities', 'activity_id'],
        'quiz_feedback_bands' => ['activities', 'activity_id'],
        'forums' => ['activities', 'activity_id'],
        'feedbacks' => ['activities', 'activity_id'],
        'feedback_items' => ['activities', 'activity_id'],
        'glossaries' => ['activities', 'activity_id'],
        'glossary_categories' => ['activities', 'activity_id'],
        'lessons' => ['activities', 'activity_id'],
        'lesson_pages' => ['activities', 'activity_id'],
        'wikis' => ['activities', 'activity_id'],
        'record_sets' => ['activities', 'activity_id'],
        'record_fields' => ['activities', 'activity_id'],
        'workshops' => ['activities', 'activity_id'],
        'workshop_criteria' => ['activities', 'activity_id'],
        'workshop_levels' => ['workshop_criteria', 'workshop_criterion_id'],
        'lti_tools' => ['courses', 'course_id'],
        'lti_activities' => ['activities', 'activity_id'],
    ];

    /** Who is in the course and what they did. Only site staff may put these in a file or take them out of one. */
    public const array PEOPLE = [
        'enrolments' => ['courses', 'course_id'],
        'group_members' => ['groups', 'group_id'],
        'activity_completions' => ['activities', 'activity_id'],
        'grades' => ['grade_items', 'grade_item_id'],
        'assignment_overrides' => ['activities', 'activity_id'],
        'assignment_participants' => ['activities', 'activity_id'],
        'submissions' => ['activities', 'activity_id'],
        'submission_comments' => ['submissions', 'submission_id'],
        'grading_results' => ['submissions', 'submission_id'],
        'choice_answers' => ['activities', 'activity_id'],
        'quiz_overrides' => ['activities', 'activity_id'],
        'quiz_attempts' => ['activities', 'activity_id'],
        'quiz_answers' => ['quiz_attempts', 'quiz_attempt_id'],
        'discussions' => ['activities', 'activity_id'],
        'posts' => ['discussions', 'discussion_id'],
        'post_ratings' => ['posts', 'post_id'],
        'forum_subscriptions' => ['activities', 'activity_id'],
        'discussion_subscriptions' => ['discussions', 'discussion_id'],
        'feedback_responses' => ['activities', 'activity_id'],
        'feedback_answers' => ['feedback_responses', 'feedback_response_id'],
        'feedback_respondents' => ['activities', 'activity_id'],
        'glossary_entries' => ['activities', 'activity_id'],
        'glossary_aliases' => ['glossary_entries', 'glossary_entry_id'],
        'glossary_category_entry' => ['glossary_entries', 'glossary_entry_id'],
        'glossary_comments' => ['glossary_entries', 'glossary_entry_id'],
        'lesson_attempts' => ['activities', 'activity_id'],
        'lesson_answers' => ['lesson_attempts', 'lesson_attempt_id'],
        'wiki_pages' => ['activities', 'activity_id'],
        'wiki_versions' => ['wiki_pages', 'wiki_page_id'],
        'wiki_comments' => ['wiki_pages', 'wiki_page_id'],
        'records' => ['activities', 'activity_id'],
        'record_values' => ['records', 'record_id'],
        'record_comments' => ['records', 'record_id'],
        'workshop_submissions' => ['activities', 'activity_id'],
        'workshop_assessments' => ['workshop_submissions', 'workshop_submission_id'],
        'workshop_scores' => ['workshop_assessments', 'workshop_assessment_id'],
    ];

    /** Of those, what teachers gave for the work. A backup may leave it out. */
    public const array GRADES = ['grades', 'grading_results'];

    /** Empty here means "everyone" or "something else", so a row whose link is gone is left out instead. */
    public const array KEEP_LINK = [
        'grade_items.activity_id', 'quiz_slots.question_id', 'posts.private_to_user_id',
        'assignment_overrides.user_id', 'assignment_overrides.group_id', 'quiz_overrides.user_id', 'quiz_overrides.group_id',
        'wiki_pages.user_id', 'wiki_pages.group_id',
    ];

    /** Fixed lists that are not an enum in the model. */
    private const array CHOICES = [
        'courses.format' => ['sections', 'weekly', 'single'],
        'courses.group_mode' => ['none', 'separate', 'visible'],
        'activities.group_mode' => ['none', 'separate', 'visible'],
        'enrolments.status' => ['active', 'suspended'],
    ];

    /** @var array<string, array{columns: array<string, array{type: string, nullable: bool}>, links: array<string, array{string, string}>, casts: array<string, string>}> */
    private static array $facts = [];

    /** @return array<string, array{0: string, 1: string, 2?: class-string}|null> with those of plugins, which also name their model */
    public static function all(bool $people): array
    {
        return self::CONTENT + Modules::get('content_tables') + ($people ? self::PEOPLE + Modules::get('people_tables') : []);
    }

    /** @return array<string, array{type: string, nullable: bool}> without passwords and keys, which never go into a file or come out of one */
    public static function columns(string $table): array
    {
        return self::facts($table)['columns'];
    }

    /** @return array<string, array{string, string}> column => [table, column it points at] */
    public static function links(string $table): array
    {
        return self::facts($table)['links'];
    }

    public static function isList(string $table, string $column): bool
    {
        return in_array(self::facts($table)['casts'][$column] ?? null, ['array', 'json', 'object', 'collection'], true);
    }

    /** Checks one value of a file against its column. Links are checked elsewhere. */
    public static function clean(string $table, string $column, mixed $value): string|int|float|bool|null
    {
        $facts = self::facts($table);
        $type = $facts['columns'][$column]['type'];
        $cast = $facts['casts'][$column] ?? '';

        if ($value === null && $facts['columns'][$column]['nullable']) {
            return null;
        }

        $good = is_scalar($value) && match (true) {
            is_a($cast, BackedEnum::class, true) => is_string($value) && $cast::tryFrom($value) !== null,
            isset(self::CHOICES["$table.$column"]) => in_array($value, self::CHOICES["$table.$column"], true),
            $cast === 'json' => is_string($value) && json_validate($value), // may hold one word or number, such as a feedback answer
            self::isList($table, $column) => is_string($value) && is_array($list = json_decode($value, true)) && self::hasPlainIds($list),
            Str::is(['url', '*_url'], $column) => $value === '' || (is_string($value) && preg_match('~^https?://[^\s]+$~iD', $value) === 1),
            in_array($type, ['tinyint(1)', 'bool', 'boolean'], true) => in_array($value, [true, false, 0, 1, '0', '1'], true),
            Str::contains($type, 'int') => filter_var($value, FILTER_VALIDATE_INT) !== false,
            Str::contains($type, ['numeric', 'decimal', 'double', 'float', 'real']) => is_numeric($value),
            Str::contains($type, ['date', 'time']) => is_string($value) && DateTimeImmutable::createFromFormat('!Y-m-d H:i:s', $value) !== false,
            default => is_string($value) || is_int($value) || is_float($value),
        };

        if (! $good) {
            throw new BadBackup(__('This file is damaged or was changed: :place holds a value that is not allowed.', ['place' => "$table.$column"]));
        }

        return is_string($value) ? Text::clean($value) : $value;
    }

    /**
     * Pages use the ids inside a list in names and scripts, so they are plain words here as they are in every editor.
     *
     * @param  array<array-key, mixed>  $list
     */
    private static function hasPlainIds(array $list): bool
    {
        $good = true;
        array_walk_recursive($list, function (mixed $value, int|string $key) use (&$good): void {
            $good = $good && ($key !== 'id' || preg_match('/^[\w-]{0,64}$/D', (string) $value) === 1);
        });

        return $good;
    }

    /** @return array{columns: array<string, array{type: string, nullable: bool}>, links: array<string, array{string, string}>, casts: array<string, string>} */
    private static function facts(string $table): array
    {
        return self::$facts[$table] ??= (function () use ($table): array {
            $model = self::all(true)[$table][2] ?? 'App\\Models\\'.Str::studly(Str::singular($table));
            $casts = class_exists($model) ? (new $model)->getCasts() : [];
            $secret = array_filter($casts, fn (string $cast) => Str::startsWith($cast, ['encrypted', 'hashed']));
            $columns = $links = [];

            foreach (Schema::getColumns($table) as $column) {
                if (! isset($secret[$column['name']]) && ! in_array($column['name'], ['password', 'enrolment_key', 'secret', 'consumer_key'], true)) {
                    $columns[$column['name']] = ['type' => Str::lower($column['type']), 'nullable' => $column['nullable']];
                }
            }

            foreach (Schema::getForeignKeys($table) as $key) {
                // The second half of a double key (section and course) has a key of its own.
                foreach ($key['columns'] as $i => $column) {
                    if (in_array($key['foreign_columns'][$i], ['id', 'activity_id'], true)) {
                        $links[$column] = [$key['foreign_table'], $key['foreign_columns'][$i]];
                    }
                }
            }

            return compact('columns', 'links', 'casts');
        })();
    }
}
