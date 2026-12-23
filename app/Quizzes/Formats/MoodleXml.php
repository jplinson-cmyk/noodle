<?php

namespace App\Quizzes\Formats;

use Illuminate\Support\Str;
use InvalidArgumentException;
use SimpleXMLElement;
use XMLWriter;

/** Question files in the XML exchange format of Moodle, to bring questions in and take them out. */
class MoodleXml implements QuestionFormat
{
    /** Names of types in the file, to ours. */
    private const TYPES = [
        'multichoice' => 'single_choice', 'truefalse' => 'true_false', 'shortanswer' => 'short_answer', 'numerical' => 'numeric',
        'essay' => 'essay', 'matching' => 'matching', 'description' => 'description', 'cloze' => 'cloze', 'gapselect' => 'gap_select', 'ordering' => 'ordering',
    ];

    public static function read(string $text): array
    {
        // A document type can define entities that read files or fill the memory. Question files never have one.
        if (stripos($text, '<!DOCTYPE') !== false || stripos($text, '<!ENTITY') !== false) {
            throw new InvalidArgumentException(__('This file has a document type, which is not allowed.'));
        }

        $before = libxml_use_internal_errors(true);
        $xml = simplexml_load_string($text, SimpleXMLElement::class, LIBXML_NONET | LIBXML_NOCDATA);
        libxml_clear_errors();
        libxml_use_internal_errors($before);

        if ($xml === false || $xml->getName() !== 'quiz') {
            throw new InvalidArgumentException(__('This is not a file with questions in Moodle XML.'));
        }

        // Asked again of what was read, because UTF-7 hides the word from the search above.
        if (dom_import_simplexml($xml)->ownerDocument->doctype !== null) {
            throw new InvalidArgumentException(__('This file has a document type, which is not allowed.'));
        }

        $questions = [];
        $category = null;

        foreach ($xml->question as $question) {
            $type = (string) $question['type'];

            if ($type === 'category') {
                $category = CategoryPath::read((string) $question->category->text);

                continue;
            }

            $name = Str::limit(Str::squish((string) $question->name->text), 250, '');

            $questions[] = isset(self::TYPES[$type])
                ? [...self::question(self::TYPES[$type], $question, $name), 'category' => $category]
                : __(':name: questions of the type ":type" cannot be imported.', ['name' => $name ?: '?', 'type' => Str::limit($type, 40)]);
        }

        return $questions;
    }

    public static function write(iterable $questions): string
    {
        $names = array_flip(self::TYPES) + ['multiple_choice' => 'multichoice'];
        $category = null;
        $xml = new XMLWriter;
        $xml->openMemory();
        $xml->setIndent(true);
        $xml->startDocument('1.0', 'UTF-8');
        $xml->startElement('quiz');

        foreach ($questions as $question) {
            if (($question['category'] ?? null) !== $category) {
                $category = $question['category'];
                $xml->startElement('question');
                $xml->writeAttribute('type', 'category');
                self::text($xml, 'category', CategoryPath::write($category));
                $xml->endElement();
            }

            if (! isset($names[$question['type']])) {
                $xml->writeComment(' '.str_replace('--', '- ', __('Left out, because this format has no such type: :name', ['name' => $question['form']['name']])).' ');

                continue;
            }

            $xml->startElement('question');
            $xml->writeAttribute('type', $names[$question['type']]);
            self::writeQuestion($xml, $question);
            $xml->endElement();
        }

        $xml->endElement();

        return $xml->outputMemory();
    }

    /** @return array<string, mixed> */
    private static function question(string $type, SimpleXMLElement $xml, string $name): array
    {
        $text = self::textOf($xml->questiontext);
        $many = $type === 'single_choice' && ! self::yes($xml->single, true);
        $answers = [];

        foreach ($xml->answer as $answer) {
            $answers[] = [
                'text' => self::textOf($answer),
                'fraction' => (float) $answer['fraction'],
                'feedback' => self::textOf($answer->feedback),
                'tolerance' => (string) ($answer->tolerance ?? 0) ?: '0',
            ];
        }

        $form = [
            'name' => $name !== '' ? $name : Str::limit(Str::squish($text), 80),
            'text' => $text,
            'default_mark' => (string) round((float) ($xml->defaultgrade ?? 1), 2),
            'general_feedback' => self::textOf($xml->generalfeedback),
            'penalty' => (string) round(100 * (float) ($xml->penalty ?? 0), 5),
            'hints' => [],
            'combined' => [
                'correct' => self::textOf($xml->correctfeedback),
                'partial' => self::textOf($xml->partiallycorrectfeedback),
                'incorrect' => self::textOf($xml->incorrectfeedback),
            ],
            'show_count' => isset($xml->shownumcorrect),
            'shuffle' => self::yes($xml->shuffleanswers, false),
            ...match ($type) {
                'single_choice' => [
                    'multiple' => $many,
                    'numbering' => in_array((string) $xml->answernumbering, ['abc', 'ABCD', '123', 'none'], true) ? (string) $xml->answernumbering : 'abc',
                    'instructions' => self::yes($xml->showstandardinstruction, true),
                    'choices' => array_map(fn (array $answer) => array_diff_key($answer, ['tolerance' => 1]), $answers),
                ],
                'true_false' => self::trueFalse($answers),
                'short_answer' => ['case_sensitive' => self::yes($xml->usecase, false), 'answers' => $answers],
                'numeric' => self::numeric($xml, $answers),
                'essay' => [
                    'format' => match ((string) $xml->responseformat) {
                        'plain' => 'plain', 'monospaced' => 'monospaced', 'editorfilepicker' => 'editor_files', 'noinline' => 'none', default => 'editor',
                    },
                    'attachments' => (string) max(-1, min(3, (int) $xml->attachments)),
                    'attachments_required' => (string) max(0, min(3, (int) $xml->attachmentsrequired)),
                    // Only extensions such as ".pdf". Named groups of types, such as "document", mean nothing here.
                    'file_types' => preg_match_all('/(?<![^\s,;])\.([a-z0-9]+)/i', (string) $xml->filetypeslist, $types) ? implode(', ', $types[1]) : '',
                    'max_file_mb' => (int) $xml->maxbytes > 0 ? (string) min(1000, (int) ceil((int) $xml->maxbytes / 1048576)) : '',
                    'required' => self::yes($xml->responserequired, true),
                    'lines' => (string) max(5, min(40, (int) ($xml->responsefieldlines ?? 10) ?: 10)),
                    'template' => self::textOf($xml->responsetemplate),
                    'grader_info' => self::textOf($xml->graderinfo),
                ],
                'matching' => ['pairs' => self::each($xml->subquestion, fn (SimpleXMLElement $pair) => ['stem' => self::textOf($pair), 'answer' => trim((string) $pair->answer->text)])],
                'gap_select' => ['words' => self::each($xml->selectoption, fn (SimpleXMLElement $word) => ['text' => trim((string) $word->text), 'group' => (string) ($word->group ?? 1)])],
                // The answers of an ordering question are numbered in their right order by "fraction".
                'ordering' => ['items' => collect($answers)->sortBy('fraction')->map(fn (array $answer) => ['text' => $answer['text']])->values()->all()],
                // Files leave the mark out here: it is the sum of the marks of the gaps.
                'cloze' => ! isset($xml->defaultgrade) && preg_match_all('/\{(\d*):[a-z_]+:/i', $text, $gaps)
                    ? ['default_mark' => (string) array_sum(array_map(fn (string $mark) => max(1, (int) $mark), $gaps[1]))] : [],
                default => [],
            },
        ];

        foreach ($xml->hint as $hint) {
            $form['hints'][] = ['text' => self::textOf($hint), 'clear' => isset($hint->clearwrong), 'count' => isset($hint->shownumcorrect)];
        }

        return [
            'type' => $many ? 'multiple_choice' : $type,
            'form' => $form,
            'tags' => self::each($xml->tags->tag ?? null, fn (SimpleXMLElement $tag) => trim((string) $tag->text)),
            'id_number' => Str::limit(trim((string) $xml->idnumber), 100, '') ?: null,
        ];
    }

    /**
     * @param  list<array<string, mixed>>  $answers
     * @return array<string, string>
     */
    private static function trueFalse(array $answers): array
    {
        $byText = collect($answers)->keyBy(fn (array $answer) => strtolower($answer['text']));

        return [
            'right' => ($byText['true']['fraction'] ?? 0) > 0 ? 'true' : 'false',
            'feedback_true' => $byText['true']['feedback'] ?? '',
            'feedback_false' => $byText['false']['feedback'] ?? '',
        ];
    }

    /**
     * @param  list<array<string, mixed>>  $answers
     * @return array<string, mixed>
     */
    private static function numeric(SimpleXMLElement $xml, array $answers): array
    {
        $units = self::each($xml->units->unit ?? null, fn (SimpleXMLElement $unit) => ['name' => trim((string) $unit->unit_name), 'multiplier' => (string) $unit->multiplier]);

        return ['answers' => $answers] + ($units === [] ? [] : [
            'units' => $units,
            'unit_mode' => (int) $xml->unitgradingtype > 0 ? 'required' : 'optional',
            'unit_input' => in_array((int) $xml->showunits, [1, 2], true) ? 'select' : 'text',
            'unit_penalty' => (string) min(1, (float) $xml->unitpenalty),
        ]);
    }

    /** @param  array<string, mixed>  $question */
    private static function writeQuestion(XMLWriter $xml, array $question): void
    {
        $form = $question['form'];
        $type = $question['type'];
        $flag = fn (string $name, bool $on) => $xml->writeElement($name, $on ? 'true' : 'false');

        self::text($xml, 'name', $form['name']);
        self::text($xml, 'questiontext', $form['text'], true);
        self::text($xml, 'generalfeedback', $form['general_feedback'], true);
        $xml->writeElement('defaultgrade', (string) $form['default_mark']);
        $xml->writeElement('penalty', (string) round((float) $form['penalty'] / 100, 7));
        $xml->writeElement('hidden', '0');
        $xml->writeElement('idnumber', (string) ($question['id_number'] ?? ''));

        if (in_array($type, ['single_choice', 'multiple_choice', 'matching', 'gap_select', 'ordering'], true)) {
            $flag('shuffleanswers', (bool) $form['shuffle']);
            self::text($xml, 'correctfeedback', $form['combined']['correct'], true);
            self::text($xml, 'partiallycorrectfeedback', $form['combined']['partial'], true);
            self::text($xml, 'incorrectfeedback', $form['combined']['incorrect'], true);

            if ($form['show_count']) {
                $xml->writeElement('shownumcorrect');
            }
        }

        switch ($type) {
            case 'single_choice':
            case 'multiple_choice':
                $flag('single', $type === 'single_choice');
                $xml->writeElement('answernumbering', $form['numbering']);
                $xml->writeElement('showstandardinstruction', $form['instructions'] ? '1' : '0');
                self::writeAnswers($xml, $form['choices'], true);
                break;

            case 'true_false':
                self::writeAnswers($xml, array_map(fn (string $side) => [
                    'text' => $side, 'fraction' => $form['right'] === $side ? 100 : 0, 'feedback' => $form["feedback_{$side}"],
                ], ['true', 'false']));
                break;

            case 'short_answer':
                $xml->writeElement('usecase', $form['case_sensitive'] ? '1' : '0');
                self::writeAnswers($xml, $form['answers']);
                break;

            case 'numeric':
                self::writeAnswers($xml, $form['answers'], false, true);

                if ($form['unit_mode'] !== 'none') {
                    $xml->startElement('units');

                    foreach (array_filter($form['units'], fn (array $unit) => filled($unit['name'])) as $unit) {
                        $xml->startElement('unit');
                        $xml->writeElement('multiplier', $unit['multiplier']);
                        $xml->writeElement('unit_name', $unit['name']);
                        $xml->endElement();
                    }

                    $xml->endElement();
                }

                $xml->writeElement('unitgradingtype', $form['unit_mode'] === 'required' ? '1' : '0');
                $xml->writeElement('unitpenalty', (string) $form['unit_penalty']);
                $xml->writeElement('showunits', match (true) {
                    $form['unit_mode'] === 'none' => '3', $form['unit_input'] === 'select' => '2', default => '0',
                });
                $xml->writeElement('unitsleft', '0');
                break;

            case 'essay':
                $xml->writeElement('responseformat', ['editor_files' => 'editorfilepicker', 'none' => 'noinline'][$form['format']] ?? $form['format']);
                $xml->writeElement('responserequired', $form['required'] ? '1' : '0');
                $xml->writeElement('responsefieldlines', (string) $form['lines']);
                $xml->writeElement('attachments', (string) $form['attachments']);
                $xml->writeElement('attachmentsrequired', (string) $form['attachments_required']);
                $xml->writeElement('maxbytes', (string) ((int) $form['max_file_mb'] * 1048576));
                $xml->writeElement('filetypeslist', $form['file_types'] === '' ? '' : '.'.str_replace(', ', ',.', $form['file_types']));
                self::text($xml, 'graderinfo', $form['grader_info'], true);
                self::text($xml, 'responsetemplate', $form['template'], true);
                break;

            case 'matching':
                foreach (array_filter($form['pairs'], fn (array $pair) => filled($pair['answer'])) as $pair) {
                    $xml->startElement('subquestion');
                    $xml->writeAttribute('format', 'markdown');
                    $xml->writeElement('text', (string) $pair['stem']);
                    self::text($xml, 'answer', $pair['answer']);
                    $xml->endElement();
                }
                break;

            case 'gap_select':
                foreach ($form['words'] as $word) {
                    $xml->startElement('selectoption');
                    $xml->writeElement('text', (string) $word['text']);
                    $xml->writeElement('group', (string) $word['group']);
                    $xml->endElement();
                }
                break;

            case 'ordering':
                self::writeAnswers($xml, array_map(fn (array $item, int $index) => ['text' => $item['text'], 'fraction' => $index + 1, 'feedback' => ''],
                    $form['items'], array_keys($form['items'])), true);
                break;
        }

        foreach ($form['hints'] as $hint) {
            $xml->startElement('hint');
            $xml->writeAttribute('format', 'markdown');
            $xml->writeElement('text', (string) $hint['text']);

            if ($hint['count'] ?? false) {
                $xml->writeElement('shownumcorrect');
            }

            if ($hint['clear'] ?? false) {
                $xml->writeElement('clearwrong');
            }

            $xml->endElement();
        }

        if ($question['tags'] ?? []) {
            $xml->startElement('tags');
            array_map(fn (string $tag) => self::text($xml, 'tag', $tag), $question['tags']);
            $xml->endElement();
        }
    }

    /** @param  array<int, array<string, mixed>>  $answers */
    private static function writeAnswers(XMLWriter $xml, array $answers, bool $markdown = false, bool $tolerance = false): void
    {
        foreach (array_filter($answers, fn (array $answer) => filled($answer['text'])) as $answer) {
            $xml->startElement('answer');
            $xml->writeAttribute('fraction', (string) $answer['fraction']);
            $xml->writeAttribute('format', $markdown ? 'markdown' : 'moodle_auto_format');
            $xml->writeElement('text', (string) $answer['text']);
            self::text($xml, 'feedback', $answer['feedback'], true);

            if ($tolerance) {
                $xml->writeElement('tolerance', (string) $answer['tolerance']);
            }

            $xml->endElement();
        }
    }

    private static function text(XMLWriter $xml, string $name, ?string $text, bool $markdown = false): void
    {
        $xml->startElement($name);

        if ($markdown) {
            $xml->writeAttribute('format', 'markdown');
        }

        $xml->writeElement('text', (string) $text);
        $xml->endElement();
    }

    private static function textOf(?SimpleXMLElement $element): string
    {
        $text = (string) ($element?->text ?? '');

        // Answers of short questions are marked "moodle_auto_format" but are plain words.
        return in_array((string) ($element['format'] ?? ''), ['html', 'moodle_auto_format'], true) && $text !== strip_tags(html_entity_decode($text))
            ? PlainText::fromHtml($text)
            : trim($text);
    }

    private static function yes(?SimpleXMLElement $element, bool $otherwise): bool
    {
        $value = strtolower(trim((string) $element));

        return $value === '' ? $otherwise : in_array($value, ['1', 'true'], true);
    }

    /**
     * @param  callable(SimpleXMLElement): mixed  $read
     * @return list<mixed>
     */
    private static function each(?SimpleXMLElement $elements, callable $read): array
    {
        $all = [];

        foreach ($elements ?? [] as $element) {
            $all[] = $read($element);
        }

        return $all;
    }
}
