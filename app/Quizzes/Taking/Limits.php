<?php

namespace App\Quizzes\Taking;

use App\Groups\Groups;
use App\Models\Activity;
use App\Models\QuizOverride;
use App\Models\User;
use Carbon\CarbonInterface;
use Illuminate\Support\Collection;

/**
 * The dates and limits that hold for one student.
 *
 * Their own override wins, then their groups' (the most generous one when they are in several), then the quiz.
 */
final readonly class Limits
{
    /**
     * @param  int|null  $minutes  null = no time limit
     * @param  int|null  $attempts  null = unlimited
     * @param  array<int, string>  $passwords  hashes; any one of them opens the quiz
     */
    private function __construct(
        public ?CarbonInterface $opensAt,
        public ?CarbonInterface $closesAt,
        public ?CarbonInterface $dueAt,
        public ?int $minutes,
        public ?int $attempts,
        public array $passwords,
    ) {}

    public static function for(Activity $activity, User $user): self
    {
        $quiz = $activity->quiz;
        [$groups, $own] = $quiz->overrides->partition(fn (QuizOverride $override) => $override->group_id !== null);
        $own = $own->firstWhere('user_id', $user->id);

        if ($groups->isNotEmpty()) {
            $groups = $groups->whereIn('group_id', Groups::of($user, $activity->course)->pluck('id'));
        }

        $values = fn (string $field): Collection => $groups->pluck($field)->filter(fn ($value) => $value !== null);
        // An override says 0 for "no limit", which is the most generous of all.
        $most = fn (string $field): ?int => $values($field)->contains(0) ? 0 : $values($field)->max();

        return new self(
            opensAt: $own?->opens_at ?? $values('opens_at')->min() ?? $activity->opens_at,
            closesAt: $own?->closes_at ?? $values('closes_at')->max() ?? $activity->closes_at,
            dueAt: $own?->due_at ?? $values('due_at')->max() ?? $activity->due_at,
            minutes: ($own?->time_limit_minutes ?? $most('time_limit_minutes') ?? $quiz->time_limit_minutes) ?: null,
            attempts: ($own?->max_attempts ?? $most('max_attempts') ?? $quiz->max_attempts) ?: null,
            passwords: $own?->password ? [$own->password] : ($values('password')->values()->all() ?: array_filter([$quiz->password])),
        );
    }

    public function notYetOpen(): bool
    {
        return $this->opensAt?->isFuture() ?? false;
    }

    public function closed(): bool
    {
        return $this->closesAt !== null && ! $this->closesAt->isFuture();
    }

    public function overdue(): bool
    {
        return $this->dueAt !== null && ! $this->dueAt->isFuture();
    }
}
