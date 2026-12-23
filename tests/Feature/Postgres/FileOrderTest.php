<?php

namespace Tests\Feature\Postgres;

use App\Models\Activity;
use App\Models\BookChapter;
use App\Models\Course;
use App\Models\File;
use App\Models\GlossaryEntry;
use App\Models\Post;
use App\Models\QuizAttempt;
use App\Models\Record;
use App\Models\Submission;
use App\Models\User;
use App\Models\WorkshopSubmission;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

/** PostgreSQL moves a row when it is saved, and puts new rows in the holes that deleted ones leave. */
class FileOrderTest extends TestCase
{
    use RefreshDatabase;

    #[TestWith([Activity::class])]
    #[TestWith([BookChapter::class])]
    #[TestWith([Course::class])]
    #[TestWith([GlossaryEntry::class])]
    #[TestWith([Post::class])]
    #[TestWith([QuizAttempt::class])]
    #[TestWith([Record::class])]
    #[TestWith([Submission::class])]
    #[TestWith([WorkshopSubmission::class])]
    public function test_files_stay_in_the_order_they_were_added(string $class): void
    {
        $owner = (new $class)->forceFill(['id' => 1]);
        $by = User::factory()->create();

        foreach (['first.txt', 'second.txt', 'third.txt'] as $name) {
            (new File)->forceFill([
                'attachable_type' => $owner->getMorphClass(), 'attachable_id' => 1, 'collection' => 'content', 'disk' => 'local',
                'path' => "files/{$name}", 'name' => $name, 'mime' => 'text/plain', 'size' => 1, 'uploaded_by' => $by->id,
            ])->save();
        }
        File::where('name', 'first.txt')->sole()->forceFill(['size' => 2])->save();
        DB::statement('analyze files'); // a live database knows its tables are small and reads them without an index

        $this->assertSame(['first.txt', 'second.txt', 'third.txt'], $owner->files()->pluck('name')->all());
    }
}
