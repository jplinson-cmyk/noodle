<?php

namespace App\Enums;

enum CourseRole: string
{
    use HasLabel;

    case Teacher = 'teacher';
    case Assistant = 'assistant';
    case Student = 'student';
}
