<?php

namespace App\Courses;

use App\Models\Course;
use App\Models\User;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Gate;
use Throwable;

/** ImportContent in the background. The page that asked reads the outcome with outcome(). */
class RunImport implements ShouldQueue
{
    use Queueable;

    public int $timeout = 1800;

    public int $tries = 1;

    /**
     * @param  string  $ticket  a random name for the outcome
     * @param  list<int>  $sectionIds
     * @param  list<int>  $activityIds
     * @param  array{names: bool, visibility: bool, groups: bool, gradebook: bool}  $options
     */
    public function __construct(
        public string $ticket,
        public User $by,
        public Course $from,
        public Course $to,
        public array $sectionIds,
        public array $activityIds,
        public array $options,
    ) {}

    public function handle(): void
    {
        // They may have lost the right while this waited.
        Gate::forUser($this->by)->authorize('update', $this->from);
        Gate::forUser($this->by)->authorize('update', $this->to);

        $before = Auth::user();
        Auth::setUser($this->by); // the log names whoever is signed in

        try {
            $result = ImportContent::run($this->from, $this->to, $this->sectionIds, $this->activityIds, $this->options);
        } finally {
            $before ? Auth::setUser($before) : Auth::forgetUser();
        }

        Cache::put(self::key($this->ticket), $result, now()->addDay());
    }

    public function failed(?Throwable $e): void
    {
        Cache::put(self::key($this->ticket), 'failed', now()->addDay());
    }

    /** @return array{sections: int, activities: int, skipped: list<string>}|'failed'|null null while it is not done */
    public static function outcome(string $ticket): array|string|null
    {
        return Cache::get(self::key($ticket));
    }

    private static function key(string $ticket): string
    {
        return "course-import:$ticket";
    }
}
