<?php

namespace App\Enums;

enum QuestionType: string
{
    case SingleChoice = 'single_choice';
    case MultipleChoice = 'multiple_choice';
    case TrueFalse = 'true_false';
    case Matching = 'matching';
    case ShortAnswer = 'short_answer';
    case Numeric = 'numeric';
    case Essay = 'essay';
    case Calculated = 'calculated';
    case Cloze = 'cloze';
    case GapSelect = 'gap_select';
    case Ordering = 'ordering';
    case Description = 'description';

    public function label(): string
    {
        return match ($this) {
            self::SingleChoice, self::MultipleChoice => __('Multiple choice'),
            self::TrueFalse => __('True or false'),
            self::Matching => __('Matching'),
            self::ShortAnswer => __('Short answer'),
            self::Numeric => __('Numerical'),
            self::Essay => __('Essay'),
            self::Calculated => __('Calculated'),
            self::Cloze => __('Embedded answers'),
            self::GapSelect => __('Select missing words'),
            self::Ordering => __('Ordering'),
            self::Description => __('Description'),
        };
    }

    /** Shown in the dialog where a teacher picks a type. */
    public function summary(): string
    {
        return match ($this) {
            self::SingleChoice, self::MultipleChoice => __('Pick one or several answers from a list. Each choice can be worth part of the mark and have its own feedback.'),
            self::TrueFalse => __('A statement that is either true or false.'),
            self::Matching => __('Pair each item on the left with an answer from a menu.'),
            self::ShortAnswer => __('Type a word or phrase. It is compared with the answers you accept, which may contain * as a wildcard.'),
            self::Numeric => __('Type a number. You decide how far off it may be, and whether a unit is needed.'),
            self::Essay => __('Write a longer answer. A person marks it.'),
            self::Calculated => __('A numerical question whose numbers change from one attempt to the next. The answer is a formula.'),
            self::Cloze => __('A text with several small questions inside it: menus, words and numbers.'),
            self::GapSelect => __('A text with gaps. Each gap is filled from a menu.'),
            self::Ordering => __('Put a list of items in the right order.'),
            self::Description => __('Text or instructions between questions. It has no answer and no mark.'),
        };
    }

    public function icon(): string
    {
        return match ($this) {
            self::SingleChoice, self::MultipleChoice => 'list-bullet',
            self::TrueFalse => 'check-circle',
            self::Matching => 'arrows-right-left',
            self::ShortAnswer => 'pencil',
            self::Numeric => 'hashtag',
            self::Essay => 'document-text',
            self::Calculated => 'calculator',
            self::Cloze => 'puzzle-piece',
            self::GapSelect => 'chevron-up-down',
            self::Ordering => 'bars-3-bottom-left',
            self::Description => 'information-circle',
        };
    }

    /** The types in the chooser. One entry covers single and multiple choice. @return list<self> */
    public static function choosable(): array
    {
        return array_values(array_filter(self::cases(), fn (self $type) => $type !== self::MultipleChoice));
    }

    public function isChoice(): bool
    {
        return in_array($this, [self::SingleChoice, self::MultipleChoice], true);
    }
}
