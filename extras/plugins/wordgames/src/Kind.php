<?php

namespace Addons\Wordgames;

/** The three games that can be made of one list of words. */
enum Kind: string
{
    case Guess = 'guess';
    case Pairs = 'pairs';
    case Crossword = 'crossword';

    public function label(): string
    {
        return match ($this) {
            self::Guess => __('Guess the word'),
            self::Pairs => __('Pairs'),
            self::Crossword => __('Crossword'),
        };
    }

    /** What a student has to do. */
    public function help(): string
    {
        return match ($this) {
            self::Guess => __('Read the clue and find the word letter by letter. Each wrong letter puts out one of :count lights.', ['count' => Round::LIGHTS]),
            self::Pairs => __('Put each word together with its clue. Only the first try of each word counts.'),
            self::Crossword => __('Fill in the words that go with the clues. You can check your words :count times.', ['count' => Round::CHECKS]),
        };
    }
}
