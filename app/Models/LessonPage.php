<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * answers: [['id' => , 'text' => , 'match' => , 'response' => , 'jump' => , 'points' => ]]. It holds the
 * right answers, so it never leaves the server for a student. See App\Lesson\PageTypes for each type.
 */
#[Unguarded]
#[Hidden(['answers'])]
class LessonPage extends Model
{
    use SoftDeletes;

    protected function casts(): array
    {
        return ['answers' => 'array', 'in_menu' => 'boolean', 'allows_several' => 'boolean'];
    }

    public function isQuestion(): bool
    {
        return in_array($this->type, ['true_false', 'choice', 'short_answer', 'numeric', 'matching', 'essay'], true);
    }

    /** The most a student can earn here. */
    public function maxPoints(bool $customScoring): float
    {
        $best = max([0.0, ...array_map(fn (array $answer) => (float) ($answer['points'] ?? 0), $this->answers)]);

        return $customScoring || $best == 0.0 ? $best : 1.0;
    }
}
