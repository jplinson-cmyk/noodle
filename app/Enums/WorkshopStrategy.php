<?php

namespace App\Enums;

enum WorkshopStrategy: string
{
    case Accumulative = 'accumulative';
    case Comments = 'comments';
    case Errors = 'errors';
    case Rubric = 'rubric';

    public function label(): string
    {
        return match ($this) {
            self::Accumulative => __('Accumulative grading'),
            self::Comments => __('Comments'),
            self::Errors => __('Number of errors'),
            self::Rubric => __('Rubric'),
        };
    }
}
