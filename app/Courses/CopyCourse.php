<?php

namespace App\Courses;

use App\Audit\Audit;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Enums\CourseRole;
use App\Models\Course;
use App\Models\CourseCopy;
use App\Models\User;
use App\Notifications\Courses\CourseCopied;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Throwable;

/** A copy is a backup without people, restored at once as a new course. */
class CopyCourse implements ShouldQueue
{
    use Queueable;

    public int $timeout = 1800;

    public int $tries = 1;

    public bool $deleteWhenMissingModels = true;

    public function __construct(public CourseCopy $copy) {}

    public function handle(): void
    {
        $by = $this->copy->user;

        // They may have lost the right while this waited.
        Gate::forUser($by)->authorize('copy', $this->copy->source);
        $this->copy->update(['status' => 'running']);

        $disk = Storage::disk('local');
        $disk->makeDirectory('course-copies');
        $path = 'course-copies/'.Str::random(40).'.zip';

        try {
            Writer::write($this->copy->source, $disk->path($path), people: false, files: true);
            $archive = Archive::open($disk->path($path));

            try {
                [$course, $notes] = Restorer::restore($archive, $by, [
                    'title' => $this->copy->settings['title'],
                    'code' => $this->copy->settings['code'],
                    'category_id' => $this->copy->settings['category_id'],
                ], false);
            } finally {
                $archive->close();
            }
        } finally {
            $disk->delete($path);
        }

        $before = Auth::user();
        Auth::setUser($by); // enrolments and the log name whoever is signed in

        try {
            DB::transaction(fn () => $this->finish($course, $by, $notes['check']));
        } finally {
            $before ? Auth::setUser($before) : Auth::forgetUser();
        }

        $by->notify(new CourseCopied($course));
    }

    public function failed(?Throwable $e): void
    {
        $this->copy->update(['status' => 'failed']);
    }

    /** @param  list<string>  $check  titles that could not be copied exactly and are hidden */
    private function finish(Course $course, User $by, array $check): void
    {
        $settings = $this->copy->settings;

        $course->update([
            'is_published' => $settings['is_published'],
            'starts_at' => $settings['starts_at'] ? Date::parse($settings['starts_at']) : null,
            'ends_at' => $settings['ends_at'] ? Date::parse($settings['ends_at']) : null,
        ]);
        Enrolments::add($course, $by, CourseRole::Teacher);
        Audit::log('course.copied', $course, $course, ['from' => $this->copy->source->code, 'title' => $course->title]);
        $this->copy->update(['status' => 'complete', 'target_id' => $course->id, 'settings' => ['check' => $check] + $settings]);
    }
}
