<?php

namespace App\Enums;

enum WorkshopPhase: string
{
    case Setup = 'setup';
    case Submission = 'submission';
    case Assessment = 'assessment';
    case Evaluation = 'evaluation';
    case Closed = 'closed';

    public function label(): string
    {
        return match ($this) {
            self::Setup => __('Setup phase'),
            self::Submission => __('Submission phase'),
            self::Assessment => __('Assessment phase'),
            self::Evaluation => __('Grading evaluation phase'),
            self::Closed => __('Closed'),
        };
    }
}
