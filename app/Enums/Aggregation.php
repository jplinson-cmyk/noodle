<?php

namespace App\Enums;

/** How a grade category turns the marks inside it into one total. */
enum Aggregation: string
{
    case Natural = 'natural';
    case WeightedMean = 'weighted_mean';
    case SimpleWeighted = 'simple_weighted';
    case Mean = 'mean';
    case Median = 'median';
    case Lowest = 'lowest';
    case Highest = 'highest';
    case Mode = 'mode';

    public function label(): string
    {
        return match ($this) {
            self::Natural => __('Natural'),
            self::WeightedMean => __('Weighted mean of grades'),
            self::SimpleWeighted => __('Simple weighted mean of grades'),
            self::Mean => __('Mean of grades'),
            self::Median => __('Median of grades'),
            self::Lowest => __('Lowest grade'),
            self::Highest => __('Highest grade'),
            self::Mode => __('Mode of grades'),
        };
    }

    public function help(): string
    {
        return match ($this) {
            self::Natural => __('Adds up the points. Bigger maximums count more, unless you set a weight yourself.'),
            self::WeightedMean => __('Averages the percentages, using the weight you give each item.'),
            self::SimpleWeighted => __('Averages the percentages, using each maximum grade as the weight.'),
            self::Mean => __('Averages the percentages. Every item counts the same.'),
            self::Median => __('Takes the middle percentage.'),
            self::Lowest => __('Takes the lowest percentage.'),
            self::Highest => __('Takes the highest percentage.'),
            self::Mode => __('Takes the percentage that comes up most often.'),
        };
    }

    public function usesWeights(): bool
    {
        return in_array($this, [self::Natural, self::WeightedMean], true);
    }

    public function allowsExtraCredit(): bool
    {
        return in_array($this, [self::Natural, self::SimpleWeighted], true);
    }
}
