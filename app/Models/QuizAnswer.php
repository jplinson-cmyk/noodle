<?php

namespace App\Models;

use App\Quizzes\EssayFiles;
use Database\Factories\QuizAnswerFactory;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One question as this student saw it, and their response.
 *
 * question: type, prompt and what the type needs, in the order shown. answer_key: the key plus 'explanation'.
 * Shapes of both and of response: see App\Quizzes\AnswerMarker.
 * slot: the question's place in the quiz, the same for every student. position and page: what this student saw.
 * tries: earlier checked answers, [['response' => , 'fraction' => 0..1, 'at' => ]].
 * state: null while open, then correct, partial, incorrect, unanswered, needs_marking or information.
 */
#[Unguarded]
#[Hidden(['answer_key', 'tries'])]
class QuizAnswer extends Model
{
    /** @use HasFactory<QuizAnswerFactory> */
    use HasFactory;

    protected $attributes = ['flagged' => false, 'page' => 1];

    protected static function booted(): void
    {
        // An attempt that builds on the last one starts with its answers.
        static::creating(function (QuizAnswer $answer) {
            if ($answer->response['files'] ?? []) {
                $answer->response = EssayFiles::copy($answer->response, $answer->attempt);
            }
        });

        // The attempt page saves only the text of an essay. Files change through EssayFiles, which always names them.
        static::updating(function (QuizAnswer $answer) {
            $files = $answer->getOriginal('response')['files'] ?? [];

            if ($files !== [] && ! isset($answer->response['files'])) {
                $answer->response = [...$answer->response ?? [], 'files' => $files];
            }
        });
    }

    protected function casts(): array
    {
        return [
            'question' => 'array',
            'answer_key' => 'array',
            'response' => 'array',
            'tries' => 'array',
            'flagged' => 'boolean',
            'max_points' => 'decimal:2',
            'points' => 'decimal:5',
        ];
    }

    /** @return BelongsTo<QuizAttempt, $this> */
    public function attempt(): BelongsTo
    {
        return $this->belongsTo(QuizAttempt::class, 'quiz_attempt_id');
    }

    /**
     * The question in the bank, for reports and re-marking. Show and mark from the snapshot in `question`.
     * Named so because `question` is the snapshot column.
     *
     * @return BelongsTo<Question, $this>
     */
    public function bankQuestion(): BelongsTo
    {
        return $this->belongsTo(Question::class, 'question_id')->withTrashed();
    }

    /** @return BelongsTo<User, $this> */
    public function marker(): BelongsTo
    {
        return $this->belongsTo(User::class, 'marked_by');
    }
}
