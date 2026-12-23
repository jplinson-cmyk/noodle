<?php

namespace App\Enums;

enum GradingMethod: string
{
    case Highest = 'highest';
    case Average = 'average';
    case First = 'first';
    case Latest = 'latest';

    public function label(): string
    {
        return match ($this) {
            self::Highest => __('Highest grade'),
            self::Average => __('Average grade'),
            self::First => __('First attempt'),
            self::Latest => __('Last attempt'),
        };
    }
}
