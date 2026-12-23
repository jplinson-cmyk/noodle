<?php

namespace App\Quizzes\Authoring;

use App\Assignments\AssignmentType;
use App\Enums\QuestionType;
use App\Models\QuestionVersion;
use App\Quizzes\EssayFiles;
use Illuminate\Support\Arr;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;

/** The fields of the question editor for each type, and the way to and from a stored version. */
class QuestionFields
{
    /** The shares of a mark an answer can be worth, in percent. */
    public const GRADES = [100, 90, 80, 75, 70, 66.66667, 60, 50, 40, 33.33333, 30, 25, 20, 16.66667, 14.28571, 12.5, 11.11111, 10, 5, 0,
        -5, -10, -11.11111, -12.5, -14.28571, -16.66667, -20, -25, -30, -33.33333, -40, -50, -60, -66.66667, -70, -75, -80, -90, -100];

    /** How many files an essay may take. -1 = no limit. */
    public const ATTACHMENTS = [0, 1, 2, 3, -1];

    public const PENALTIES = [100, 50, 33.33333, 25, 20, 10, 0];

    /** Rows the "add more" buttons append, and how many a question may have. */
    public const ROWS = [
        'choices' => ['id' => '', 'text' => '', 'fraction' => '0', 'feedback' => ''],
        'answers' => ['text' => '', 'fraction' => '100', 'feedback' => '', 'tolerance' => '0'],
        'units' => ['name' => '', 'multiplier' => '1'],
        'pairs' => ['stem' => '', 'answer' => ''],
        'words' => ['text' => '', 'group' => '1'],
        'items' => ['text' => ''],
        'hints' => ['text' => '', 'clear' => false, 'count' => false],
    ];

    public const MOST_ROWS = 50;

    /** @return array<string, mixed> an empty form */
    public static function blank(QuestionType $type): array
    {
        return [
            'name' => '',
            'text' => '',
            'default_mark' => $type === QuestionType::Description ? '0' : '1',
            'general_feedback' => '',
            'penalty' => '33.33333',
            'hints' => [],
            'combined' => ['correct' => __('Your answer is right.'), 'partial' => __('Your answer is partly right.'), 'incorrect' => __('Your answer is not right.')],
            'show_count' => false,
            'shuffle' => true,
            ...match ($type) {
                QuestionType::SingleChoice, QuestionType::MultipleChoice => [
                    'multiple' => $type === QuestionType::MultipleChoice, 'all_or_nothing' => false, 'numbering' => 'abc', 'instructions' => true,
                    'choices' => self::rows('choices', 5),
                ],
                QuestionType::TrueFalse => ['right' => 'true', 'feedback_true' => '', 'feedback_false' => ''],
                QuestionType::ShortAnswer => ['case_sensitive' => false, 'answers' => self::rows('answers', 3)],
                QuestionType::Numeric => ['answers' => self::rows('answers', 3), 'unit_mode' => 'none', 'unit_input' => 'text', 'unit_penalty' => '0.1', 'units' => self::rows('units', 2)],
                QuestionType::Calculated => ['answers' => self::rows('answers', 1), 'decimals' => '2', 'wildcards' => []],
                QuestionType::Essay => ['format' => 'editor', 'required' => true, 'lines' => '10', 'template' => '', 'grader_info' => '',
                    'attachments' => '0', 'attachments_required' => '0', 'file_types' => '', 'max_file_mb' => ''],
                QuestionType::Matching => ['pairs' => self::rows('pairs', 3)],
                QuestionType::GapSelect => ['words' => self::rows('words', 5)],
                QuestionType::Ordering => ['items' => self::rows('items', 3)],
                default => [],
            },
        ];
    }

    /** @return list<array<string, mixed>> */
    public static function rows(string $list, int $count): array
    {
        return array_map(fn () => $list === 'choices' ? [...self::ROWS[$list], 'id' => self::newId()] : self::ROWS[$list], array_fill(0, $count, null));
    }

    /** @return array<string, mixed> the form filled from a stored version */
    public static function load(QuestionVersion $version): array
    {
        $content = $version->content ?? [];
        $key = $version->answer_key ?? [];

        return [
            ...self::blank($version->type),
            'name' => $version->name,
            'text' => $version->text,
            'default_mark' => self::number($version->default_mark),
            'general_feedback' => $version->general_feedback ?? '',
            'penalty' => self::number($key['penalty'] ?? 33.33333),
            'hints' => $key['hints'] ?? [],
            'combined' => ($key['combined'] ?? []) + ['correct' => '', 'partial' => '', 'incorrect' => ''],
            'show_count' => $key['show_count'] ?? false,
            'shuffle' => $content['shuffle'] ?? false,
            ...match ($version->type) {
                QuestionType::SingleChoice, QuestionType::MultipleChoice => self::loadChoices($version->type, $content, $key),
                QuestionType::TrueFalse => [
                    'right' => $key['correct'][0] ?? 'true',
                    'feedback_true' => $key['feedback']['true'] ?? '',
                    'feedback_false' => $key['feedback']['false'] ?? '',
                ],
                QuestionType::ShortAnswer => [
                    'case_sensitive' => $key['case_sensitive'] ?? false,
                    'answers' => self::loadAnswers($key['answers'] ?? array_map(fn (string $text) => ['text' => $text], $key['accepted'] ?? [])),
                ],
                QuestionType::Numeric => [
                    'answers' => self::loadAnswers($key['answers'] ?? [['value' => $key['value'] ?? '', 'tolerance' => $key['tolerance'] ?? 0]]),
                    'unit_mode' => $key['unit_mode'] ?? 'none',
                    'unit_input' => $content['unit_input'] ?? 'text',
                    'unit_penalty' => self::number($key['unit_penalty'] ?? 0.1),
                    'units' => array_map(fn (array $unit) => ['name' => $unit['name'], 'multiplier' => self::number($unit['multiplier'])], $key['units'] ?? []) ?: self::rows('units', 2),
                ],
                QuestionType::Calculated => [
                    'answers' => self::loadAnswers($key['answers']),
                    'decimals' => (string) $key['decimals'],
                    'wildcards' => array_map(fn (array $wildcard) => array_map(strval(...), $wildcard), $key['wildcards']),
                ],
                QuestionType::Essay => [
                    'format' => $content['format'] ?? 'plain',
                    'required' => $content['required'] ?? false,
                    'lines' => (string) ($content['lines'] ?? 10),
                    'template' => $content['template'] ?? '',
                    'grader_info' => $key['grader_info'] ?? '',
                    'attachments' => (string) ($content['attachments'] ?? 0),
                    'attachments_required' => (string) ($content['attachments_required'] ?? 0),
                    'file_types' => implode(', ', $content['file_types'] ?? []),
                    'max_file_mb' => (string) ($content['max_file_mb'] ?? ''),
                ],
                QuestionType::Matching => ['pairs' => self::loadPairs($content, $key)],
                QuestionType::GapSelect => ['words' => array_map(fn (array $word) => ['text' => $word['text'], 'group' => (string) $word['group']], $content['choices'])],
                QuestionType::Ordering => ['items' => array_map(fn (array $item) => ['text' => $item['text']], $content['items'])],
                default => [],
            },
        ];
    }

    /** @return array<string, mixed> rules for the form of this type, without a prefix */
    public static function rules(QuestionType $type): array
    {
        $line = ['nullable', 'string', 'max:1000'];
        $long = ['nullable', 'string', 'max:10000'];
        $grade = ['required', Rule::in(self::GRADES)];
        $number = 'between:-1000000000000,1000000000000';

        return [
            'name' => ['required', 'string', 'max:255'],
            'text' => ['required', 'string', 'max:50000'],
            'default_mark' => ['required', 'numeric', 'decimal:0,2', $type === QuestionType::Description ? 'min:0' : 'gt:0', 'max:999999.99'],
            'general_feedback' => $long,
            'penalty' => ['required', 'numeric', 'between:0,100'],
            'hints' => ['array', 'max:10'],
            'hints.*' => ['array:text,clear,count'],
            'hints.*.text' => $line,
            'hints.*.clear' => ['boolean'],
            'hints.*.count' => ['boolean'],
            'combined' => ['array:correct,partial,incorrect'],
            'combined.*' => $line,
            'show_count' => ['boolean'],
            'shuffle' => ['boolean'],
        ] + match ($type) {
            QuestionType::SingleChoice, QuestionType::MultipleChoice => [
                'multiple' => ['boolean'],
                'all_or_nothing' => ['boolean'],
                'numbering' => ['required', Rule::in(['abc', 'ABCD', '123', 'none'])],
                'instructions' => ['boolean'],
                'choices' => ['required', 'array', 'max:'.self::MOST_ROWS],
                'choices.*' => ['array:id,text,fraction,feedback'],
                'choices.*.id' => ['required', 'string', 'alpha_num:ascii', 'max:20', 'distinct:strict'],
                'choices.*.text' => $line,
                'choices.*.fraction' => $grade,
                'choices.*.feedback' => $line,
            ],
            QuestionType::TrueFalse => ['right' => ['required', Rule::in(['true', 'false'])], 'feedback_true' => $line, 'feedback_false' => $line],
            QuestionType::ShortAnswer => ['case_sensitive' => ['boolean'], ...self::answerRules($grade, $line)],
            QuestionType::Numeric => [
                ...self::answerRules($grade, $line),
                'answers.*.text' => ['nullable', 'numeric', $number],
                'unit_mode' => ['required', Rule::in(['none', 'optional', 'required'])],
                'unit_input' => ['required', Rule::in(['text', 'select'])],
                'unit_penalty' => ['required', 'numeric', 'between:0,1'],
                'units' => ['array', 'max:'.self::MOST_ROWS],
                'units.*' => ['array:name,multiplier'],
                'units.*.name' => ['nullable', 'string', 'max:30', 'distinct:strict'],
                'units.*.multiplier' => ['required', 'numeric', 'not_in:0', $number],
            ],
            QuestionType::Calculated => [
                ...self::answerRules($grade, $line),
                'decimals' => ['required', 'integer', 'between:0,8'],
                'wildcards' => ['array', 'max:'.self::MOST_ROWS],
                'wildcards.*' => ['array:name,min,max,decimals'],
                'wildcards.*.name' => ['required', 'string', 'regex:/^[a-z][a-z0-9_]*$/i', 'max:30', 'distinct:strict'],
                'wildcards.*.min' => ['required', 'numeric', 'between:-1000000000,1000000000'],
                'wildcards.*.max' => ['required', 'numeric', 'between:-1000000000,1000000000', 'gte:form.wildcards.*.min'],
                'wildcards.*.decimals' => ['required', 'integer', 'between:0,4'],
            ],
            QuestionType::Essay => [
                'format' => ['required', Rule::in(['editor', 'editor_files', 'plain', 'monospaced', 'none'])],
                'required' => ['boolean'],
                'lines' => ['required', 'integer', 'between:5,40'],
                'template' => $long,
                'grader_info' => $long,
                'attachments' => ['required', Rule::in(self::ATTACHMENTS)],
                'attachments_required' => ['required', 'integer', 'between:0,3'],
                'file_types' => ['nullable', 'string', 'max:200', 'regex:/^[a-z0-9., ]+$/i'],
                'max_file_mb' => ['nullable', 'integer', 'between:1,1000'],
            ],
            QuestionType::Matching => [
                'pairs' => ['required', 'array', 'max:'.self::MOST_ROWS],
                'pairs.*' => ['array:stem,answer'],
                'pairs.*.stem' => $line,
                'pairs.*.answer' => ['nullable', 'required_with:form.pairs.*.stem', 'string', 'max:1000'],
            ],
            QuestionType::GapSelect => [
                'words' => ['required', 'array', 'max:'.self::MOST_ROWS],
                'words.*' => ['array:text,group'],
                'words.*.text' => $line,
                'words.*.group' => ['required', 'integer', 'between:1,20'],
            ],
            QuestionType::Ordering => [
                'items' => ['required', 'array', 'max:'.self::MOST_ROWS],
                'items.*' => ['array:text'],
                'items.*.text' => [...$line, 'distinct:strict'],
            ],
            default => [],
        };
    }

    /**
     * @param  array<string, mixed>  $form  already checked by rules()
     * @return array<string, mixed> the columns of a version
     *
     * @throws ValidationException for what needs more than one field to judge
     */
    public static function toVersion(QuestionType $type, array $form): array
    {
        if ($type->isChoice()) {
            $type = $form['multiple'] ? QuestionType::MultipleChoice : QuestionType::SingleChoice;
        }

        [$content, $key] = match ($type) {
            QuestionType::SingleChoice, QuestionType::MultipleChoice => self::choices($type, $form),
            QuestionType::TrueFalse => [
                ['options' => [['id' => 'true', 'text' => __('True')], ['id' => 'false', 'text' => __('False')]]],
                ['correct' => [$form['right']], 'feedback' => array_filter(['true' => $form['feedback_true'], 'false' => $form['feedback_false']], filled(...))],
            ],
            QuestionType::ShortAnswer => [[], ['answers' => self::answers($form, 'text'), 'case_sensitive' => (bool) $form['case_sensitive']]],
            QuestionType::Numeric => self::numeric($form),
            QuestionType::Calculated => self::calculated($form),
            QuestionType::Essay => self::essay($form),
            QuestionType::Matching => self::matching($form),
            QuestionType::GapSelect => self::gapSelect($form),
            QuestionType::Cloze => self::cloze($form),
            QuestionType::Ordering => self::ordering($form),
            QuestionType::Description => [[], []],
        };

        if (in_array($type, [QuestionType::MultipleChoice, QuestionType::Matching, QuestionType::Ordering, QuestionType::GapSelect, QuestionType::SingleChoice], true)) {
            $key += array_filter(['combined' => array_filter($form['combined'], filled(...)), 'show_count' => (bool) $form['show_count']]);
        }

        if (! in_array($type, [QuestionType::Description, QuestionType::Essay], true)) {
            $key['penalty'] = (float) $form['penalty'];
            $key += array_filter(['hints' => array_values(array_filter($form['hints'], fn (array $hint) => filled($hint['text'])))]);
        }

        if (in_array($type, [QuestionType::SingleChoice, QuestionType::MultipleChoice, QuestionType::Matching, QuestionType::GapSelect], true)) {
            $content['shuffle'] = (bool) $form['shuffle'];
        }

        return [
            'type' => $type->value,
            'name' => trim($form['name']),
            'text' => $form['text'],
            'default_mark' => $type === QuestionType::Description ? 0 : $form['default_mark'],
            'general_feedback' => filled($form['general_feedback']) ? $form['general_feedback'] : null,
            'content' => $content ?: null,
            'answer_key' => $key ?: null,
        ];
    }

    /** @return array<string, string> messages for rules(), by the names it uses */
    public static function messages(): array
    {
        return [
            'form.name.required' => __('Give the question a name. Only staff see it.'),
            'form.text.required' => __('Write the question.'),
            'form.default_mark.gt' => __('The mark must be more than 0.'),
            'form.answers.*.text.numeric' => __('Enter a number.'),
            'form.pairs.*.answer.required_with' => __('Write the answer that belongs to this item.'),
            'form.items.*.text.distinct' => __('Two items have the same text.'),
            'form.wildcards.*.max.gte' => __('The highest value cannot be below the lowest.'),
            'form.*.*.fraction.in' => __('Choose a grade from the list.'),
        ];
    }

    public static function newId(): string
    {
        return Str::lower(Str::random(10));
    }

    /** The same text always gets the same id, and the id says nothing about the right answer. */
    public static function idFor(string $text): string
    {
        return 'o'.substr(md5($text), 0, 10);
    }

    /** "2.50" and 2.5 are shown the same way. */
    public static function number(string|int|float|null $number): string
    {
        return blank($number) ? '' : (string) (float) $number;
    }

    /** @return array<string, mixed> */
    private static function answerRules(array $grade, array $line): array
    {
        return [
            'answers' => ['required', 'array', 'max:'.self::MOST_ROWS],
            'answers.*' => ['array:text,fraction,feedback,tolerance'],
            'answers.*.text' => ['nullable', 'string', 'max:255'],
            'answers.*.fraction' => $grade,
            'answers.*.feedback' => $line,
            'answers.*.tolerance' => ['required', 'numeric', 'between:0,1000000000000'],
        ];
    }

    private static function fail(string $field, string $message): never
    {
        throw ValidationException::withMessages(["form.{$field}" => $message]);
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function choices(QuestionType $type, array $form): array
    {
        $many = $type === QuestionType::MultipleChoice;
        $choices = array_values(array_filter($form['choices'], fn (array $choice) => filled($choice['text'])));
        $texts = array_map(fn (array $choice) => trim($choice['text']), $choices);
        $fractions = array_map(floatval(...), array_column($choices, 'fraction', 'id'));
        $positive = array_filter($fractions, fn (float $fraction) => $fraction > 0);

        match (true) {
            count($choices) < 2 => self::fail('choices', __('Write at least two choices.')),
            count(array_unique($texts)) < count($texts) => self::fail('choices', __('Two choices have the same text.')),
            ! $many && max($fractions) < 100 => self::fail('choices', __('One choice must be worth 100%.')),
            $many && $positive === [] => self::fail('choices', __('Give at least one choice a grade above zero.')),
            $many && ! $form['all_or_nothing'] && abs(array_sum($positive) - 100) > 0.1 => self::fail('choices', __('The grades above zero must add up to 100%. Now they add up to :total%.', ['total' => round(array_sum($positive), 2)])),
            default => null,
        };

        $key = [
            'correct' => array_keys($many ? $positive : array_filter($fractions, fn (float $fraction) => $fraction >= 100)),
            'feedback' => array_filter(array_column($choices, 'feedback', 'id'), filled(...)),
        ];

        return [
            [
                'options' => array_map(fn (array $choice, string $text) => ['id' => $choice['id'], 'text' => $text], $choices, $texts),
                'numbering' => $form['numbering'],
                'instructions' => (bool) $form['instructions'],
            ],
            $many && $form['all_or_nothing'] ? $key : [...$key, 'fractions' => $fractions],
        ];
    }

    /** @return array<string, mixed> */
    private static function loadChoices(QuestionType $type, array $content, array $key): array
    {
        $many = $type === QuestionType::MultipleChoice;
        $correct = $key['correct'] ?? [];
        // A key without fractions is all or nothing.
        $share = self::closest($many ? 100 / max(1, count($correct)) : 100);

        return [
            'multiple' => $many,
            'all_or_nothing' => $many && ! isset($key['fractions']),
            'numbering' => $content['numbering'] ?? 'none',
            'instructions' => $content['instructions'] ?? true,
            'choices' => array_map(fn (array $option) => [
                'id' => $option['id'],
                'text' => $option['text'],
                'fraction' => self::number($key['fractions'][$option['id']] ?? (in_array($option['id'], $correct, true) ? $share : 0)),
                'feedback' => $key['feedback'][$option['id']] ?? '',
            ], $content['options'] ?? []),
        ];
    }

    /** The grade in the list nearest to this one. */
    public static function closest(float $fraction): float|int
    {
        return collect(self::GRADES)->sortBy(fn (float|int $grade) => abs($grade - $fraction))->first();
    }

    /** @return list<array<string, mixed>> */
    private static function answers(array $form, string $field): array
    {
        $answers = array_values(array_filter($form['answers'], fn (array $answer) => filled($answer['text'])));

        if ($answers === []) {
            self::fail('answers.0.text', __('Write at least one answer.'));
        }

        if (max(array_map(floatval(...), array_column($answers, 'fraction'))) < 100) {
            self::fail('answers.0.fraction', __('One answer must be worth 100%.'));
        }

        return array_map(fn (array $answer) => [
            $field => $field === 'value' ? (float) $answer['text'] : Str::squish($answer['text']),
            'fraction' => (float) $answer['fraction'],
            'feedback' => (string) $answer['feedback'],
        ] + ($field === 'text' ? [] : ['tolerance' => (float) $answer['tolerance']]), $answers);
    }

    /** @return list<array<string, string>> */
    private static function loadAnswers(array $answers): array
    {
        return array_map(fn (array $answer) => [
            'text' => (string) ($answer['text'] ?? $answer['value'] ?? ''),
            'fraction' => self::number($answer['fraction'] ?? 100),
            'feedback' => $answer['feedback'] ?? '',
            'tolerance' => self::number($answer['tolerance'] ?? 0),
        ], $answers) ?: self::rows('answers', 1);
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function numeric(array $form): array
    {
        $key = ['answers' => self::answers($form, 'value')];

        if ($form['unit_mode'] === 'none') {
            return [[], $key];
        }

        $units = array_values(array_filter($form['units'], fn (array $unit) => filled($unit['name'])));

        if ($units === []) {
            self::fail('units.0.name', __('Write at least one unit.'));
        }

        return [
            ['unit_input' => $form['unit_input']] + ($form['unit_input'] === 'select' ? ['units' => array_map(fn (array $unit) => trim($unit['name']), $units)] : []),
            [...$key, 'unit_mode' => $form['unit_mode'], 'unit_penalty' => (float) $form['unit_penalty'],
                'units' => array_map(fn (array $unit) => ['name' => trim($unit['name']), 'multiplier' => (float) $unit['multiplier']], $units)],
        ];
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function essay(array $form): array
    {
        $content = [
            'format' => $form['format'],
            'required' => (bool) $form['required'],
            'lines' => (int) $form['lines'],
            'template' => (string) $form['template'],
            'attachments' => (int) $form['attachments'],
            'attachments_required' => (int) $form['attachments_required'],
            'file_types' => AssignmentType::extensions($form['file_types']),
            'max_file_mb' => filled($form['max_file_mb']) ? (int) $form['max_file_mb'] : null,
        ];

        match (true) {
            $content['format'] === 'none' && $content['attachments'] === 0 => self::fail('attachments', __('Without a text box the answer has to be a file, so allow at least one.')),
            $content['attachments_required'] > EssayFiles::most($content) => self::fail('attachments_required', __('You cannot require more files than you allow.')),
            default => null,
        };

        return [$content, ['grader_info' => (string) $form['grader_info']]];
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function calculated(array $form): array
    {
        $answers = self::answers($form, 'text');
        $wildcards = array_map(fn (array $wildcard) => [
            'name' => $wildcard['name'], 'min' => (float) $wildcard['min'], 'max' => (float) $wildcard['max'], 'decimals' => (int) $wildcard['decimals'],
        ], array_values($form['wildcards']));
        $missing = array_diff(Formula::wildcards($form['text'], ...array_column($answers, 'text')), array_column($wildcards, 'name'));

        if ($missing !== []) {
            self::fail('wildcards', __('Set the numbers for :names.', ['names' => implode(', ', array_map(fn (string $name) => "{{$name}}", $missing))]));
        }

        foreach ($wildcards as $index => $wildcard) {
            [$lowest, $highest] = Formula::steps($wildcard);

            if ($lowest > $highest) {
                self::fail("wildcards.{$index}.max", __('No number with :count decimal places lies between the lowest and the highest.', ['count' => $wildcard['decimals']]));
            }
        }

        $key = [
            'wildcards' => $wildcards,
            'decimals' => (int) $form['decimals'],
            'answers' => array_map(fn (array $answer, array $row) => [
                'value' => $answer['text'], 'fraction' => $answer['fraction'], 'feedback' => $answer['feedback'], 'tolerance' => (float) $row['tolerance'],
            ], $answers, array_values(array_filter($form['answers'], fn (array $answer) => filled($answer['text'])))),
        ];

        try {
            Formula::draw('', [], $key);
        } catch (InvalidArgumentException $e) {
            self::fail('answers.0.text', $e->getMessage());
        }

        return [[], $key];
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function matching(array $form): array
    {
        $pairs = array_values(array_filter($form['pairs'], fn (array $pair) => filled($pair['answer'])));
        $stems = $key = $options = [];

        foreach ($pairs as $pair) {
            $answer = Str::squish($pair['answer']);
            $options[$answer] = ['id' => self::idFor($answer), 'text' => $answer];

            if (filled($pair['stem'])) {
                $stem = trim($pair['stem']);
                $stems[] = ['id' => self::idFor($stem), 'text' => $stem];
                $key[self::idFor($stem)] = self::idFor($answer);
            }
        }

        match (true) {
            count($stems) < 2 || count($options) < 3 => self::fail('pairs', __('Write at least two items and three different answers. An answer without an item is an extra wrong one.')),
            count($key) < count($stems) => self::fail('pairs', __('Two items have the same text.')),
            default => null,
        };

        return [['stems' => $stems, 'options' => array_values($options)], ['pairs' => $key]];
    }

    /** @return list<array{stem: string, answer: string}> */
    private static function loadPairs(array $content, array $key): array
    {
        $options = array_column($content['options'], 'text', 'id');
        $pairs = array_map(fn (array $stem) => ['stem' => $stem['text'], 'answer' => $options[$key['pairs'][$stem['id']]] ?? ''], $content['stems']);
        $extra = array_diff_key($options, array_flip($key['pairs']));

        return [...$pairs, ...array_map(fn (string $text) => ['stem' => '', 'answer' => $text], array_values($extra))];
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function gapSelect(array $form): array
    {
        // Positions matter: [[2]] is the second word. So only blank rows at the end may go.
        $words = $form['words'];

        while ($words !== [] && blank(end($words)['text'])) {
            array_pop($words);
        }

        preg_match_all('/\[\[(\d+)\]\]/', $form['text'], $used);

        if ($used[1] === []) {
            self::fail('text', __('Write [[1]] in the text where the first word belongs.'));
        }

        foreach ($used[1] as $number) {
            if (blank($words[(int) $number - 1]['text'] ?? null)) {
                self::fail('words', __('The text uses [[:number]], but word :number is empty.', ['number' => $number]));
            }
        }

        return [['choices' => array_map(fn (array $word) => [
            'id' => self::idFor($word['group'].$word['text']), 'text' => trim((string) $word['text']), 'group' => (int) $word['group'],
        ], $words)], []];
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function cloze(array $form): array
    {
        try {
            return array_values(ClozeText::parse($form['text']));
        } catch (InvalidArgumentException $e) {
            self::fail('text', $e->getMessage());
        }
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function ordering(array $form): array
    {
        $texts = array_values(array_filter(array_map(fn (array $item) => trim((string) $item['text']), $form['items']), filled(...)));

        if (count($texts) < 3) {
            self::fail('items', __('Write at least three items.'));
        }

        $items = array_map(fn (string $text) => ['id' => self::idFor($text), 'text' => $text], $texts);

        return [['items' => $items], ['order' => Arr::pluck($items, 'id')]];
    }
}
