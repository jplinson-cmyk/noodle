<?php

namespace App\Models;

use Database\Factories\QuizFeedbackBandFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/** Overall feedback for a quiz grade of min_percent or more, up to the next band. */
#[Unguarded]
class QuizFeedbackBand extends Model
{
    /** @use HasFactory<QuizFeedbackBandFactory> */
    use HasFactory;

    protected function casts(): array
    {
        return ['min_percent' => 'decimal:2'];
    }
}
