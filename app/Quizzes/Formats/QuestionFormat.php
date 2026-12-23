<?php

namespace App\Quizzes\Formats;

/**
 * Reads and writes one kind of question file.
 *
 * A question is ['type' => a QuestionType value, 'form' => fields of App\Quizzes\Authoring\QuestionFields that differ from blank(),
 * 'category' => ?list of names from the top down, 'tags' => ?list, 'id_number' => ?string].
 */
interface QuestionFormat
{
    /**
     * @return list<array<string, mixed>|string> questions in file order; a string says why one could not be read
     *
     * @throws \InvalidArgumentException when the file as a whole cannot be read
     */
    public static function read(string $text): array;

    /** @param  iterable<array<string, mixed>>  $questions  with every field of the form filled */
    public static function write(iterable $questions): string;
}
