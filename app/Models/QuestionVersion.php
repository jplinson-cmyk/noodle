<?php

namespace App\Models;

use App\Enums\QuestionType;
use Database\Factories\QuestionVersionFactory;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One saved state of a question. Every save adds a version; old ones never change.
 *
 * content: what a student may see while answering. answer_key: everything else. Shapes: see App\Quizzes\AnswerMarker.
 */
#[Unguarded]
#[Hidden(['answer_key', 'general_feedback'])]
class QuestionVersion extends Model
{
    /** @use HasFactory<QuestionVersionFactory> */
    use HasFactory;

    protected $attributes = ['number' => 1, 'default_mark' => 1];

    protected function casts(): array
    {
        return [
            'type' => QuestionType::class,
            'default_mark' => 'decimal:2',
            'content' => 'array',
            'answer_key' => 'array',
        ];
    }

    /** @return BelongsTo<Question, $this> */
    public function question(): BelongsTo
    {
        return $this->belongsTo(Question::class)->withTrashed();
    }

    /** @return BelongsTo<User, $this> */
    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
