<?php

namespace App\Forums;

enum ForumKind: string
{
    case Single = 'single';
    case EachUser = 'eachuser';
    case QandA = 'qanda';
    case Blog = 'blog';
    case General = 'general';

    public function label(): string
    {
        return match ($this) {
            self::Single => __('A single simple discussion'),
            self::EachUser => __('Each person posts one discussion'),
            self::QandA => __('Q and A forum'),
            self::Blog => __('Standard forum displayed in a blog-like format'),
            self::General => __('Standard forum for general use'),
        };
    }
}
