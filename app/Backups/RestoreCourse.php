<?php

namespace App\Backups;

use App\Audit\Audit;
use App\Models\Course;
use App\Models\User;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Throwable;

class RestoreCourse implements ShouldQueue
{
    use Queueable;

    public int $timeout = 1800;

    public int $tries = 1;

    /**
     * @param  string  $path  on the private disk
     * @param  array{title: string, code: string, category_id: int}  $as
     * @param  bool  $uploaded  delete the file afterwards
     */
    public function __construct(public User $by, public string $path, public array $as, public bool $people, public bool $uploaded) {}

    /** The last restore of this person: {status: queued|done|failed, title, course_id, notes, error}, kept for a week. */
    public static function state(User $user): ?array
    {
        return Cache::get("course-restore:{$user->id}");
    }

    /** @param  array<string, mixed>  $state */
    public static function remember(User $user, array $state): void
    {
        Cache::put("course-restore:{$user->id}", $state, now()->addWeek());
    }

    public function handle(): void
    {
        // They may have lost the right while this waited.
        Gate::forUser($this->by)->authorize('create', Course::class);

        $archive = Archive::open(Storage::disk('local')->path($this->path));

        try {
            [$course, $notes] = Restorer::restore($archive, $this->by, $this->as, $this->people);
        } finally {
            $archive->close();
        }

        $before = Auth::user();
        Auth::setUser($this->by);
        Audit::log('course.restored', $course, $course, ['title' => $course->title, 'from' => 'backup', 'people' => $this->people]);
        $before ? Auth::setUser($before) : Auth::forgetUser();

        $this->clear();
        self::remember($this->by, ['status' => 'done', 'title' => $course->title, 'course_id' => $course->id, 'notes' => $notes]);
    }

    public function failed(?Throwable $e): void
    {
        $this->clear();
        self::remember($this->by, [
            'status' => 'failed',
            'title' => $this->as['title'],
            'error' => $e instanceof BadBackup ? $e->getMessage() : __('The course could not be restored. Nothing was added. The server log has the reason.'),
        ]);
    }

    private function clear(): void
    {
        if ($this->uploaded) {
            Storage::disk('local')->delete($this->path);
        }
    }
}
