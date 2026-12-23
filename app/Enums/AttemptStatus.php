<?php

namespace App\Enums;

enum AttemptStatus: string
{
    use HasLabel;

    case InProgress = 'in_progress';
    case Submitted = 'submitted';
    case Graded = 'graded';
    /** Time ran out before the student submitted, and the quiz only counts what was submitted. */
    case Abandoned = 'abandoned';
}
