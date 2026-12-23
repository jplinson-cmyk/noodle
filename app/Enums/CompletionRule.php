<?php

namespace App\Enums;

enum CompletionRule: string
{
    use HasLabel;

    case None = 'none';
    case Manual = 'manual';
    case Viewed = 'viewed';
    case Submitted = 'submitted';
    case Graded = 'graded';
    case Passed = 'passed';
}
