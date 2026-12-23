<?php

namespace App\Enums;

enum QuestionBehaviour: string
{
    case Deferred = 'deferred';
    case Adaptive = 'adaptive';
    case AdaptiveNoPenalty = 'adaptive_no_penalty';
    case Immediate = 'immediate';
    case Interactive = 'interactive';

    public function label(): string
    {
        return match ($this) {
            self::Deferred => __('Deferred feedback'),
            self::Adaptive => __('Adaptive mode'),
            self::AdaptiveNoPenalty => __('Adaptive mode (no penalties)'),
            self::Immediate => __('Immediate feedback'),
            self::Interactive => __('Interactive with multiple tries'),
        };
    }

    public function summary(): string
    {
        return match ($this) {
            self::Deferred => __('Students answer everything first. Marks and feedback come after they submit.'),
            self::Adaptive => __('Students can check each answer and try again. Every wrong try costs part of the mark.'),
            self::AdaptiveNoPenalty => __('Students can check each answer and try again at no cost.'),
            self::Immediate => __('Students check each answer once and see feedback straight away.'),
            self::Interactive => __('After a wrong try students read a hint and try again for fewer marks. A question allows one try more than it has hints.'),
        };
    }

    /** Whether the student sees marks or feedback before submitting. */
    public function isDeferred(): bool
    {
        return $this === self::Deferred;
    }
}
