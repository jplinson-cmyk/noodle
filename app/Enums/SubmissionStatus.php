<?php

namespace App\Enums;

enum SubmissionStatus: string
{
    use HasLabel;

    case Draft = 'draft';
    case Submitted = 'submitted';
    case Marked = 'marked';
}
