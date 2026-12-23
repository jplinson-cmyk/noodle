<?php

namespace Tests\Feature\Review;

use App\Enums\CourseRole;
use App\Files\FileStore;
use App\Livewire\Courses\EditCourse;
use App\Livewire\Courses\Participants;
use App\Livewire\Settings\Profile;
use App\Models\Course;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PrivacyTest extends TestCase
{
    use RefreshDatabase;

    /** @param  'end'|'unpublish'|'delete'|null  $change  what staff do before the queue worker gets to the notice */
    #[DataProvider('changesBeforeTheWorkerRuns')]
    public function test_a_queued_course_notice_is_dropped_when_the_person_may_no_longer_see_the_course(?string $change, int $told): void
    {
        config(['queue.default' => 'database']);
        $course = Course::factory()->create(['title' => 'Secret course']);
        $manager = User::factory()->manager()->create();
        $student = User::factory()->create();

        $page = Livewire::actingAs($manager)->test(Participants::class, ['course' => $course])
            ->set('emails', $student->email)->call('add')->assertHasNoErrors();
        $this->assertSame(2, DB::table('jobs')->count()); // site and email

        match ($change) {
            'end' => $page->call('end', $student->enrolments()->sole()->id),
            'unpublish', 'delete' => Livewire::actingAs($manager)->test(EditCourse::class, ['course' => $course])->call($change),
            null => null,
        };

        $this->artisan('queue:work', ['--stop-when-empty' => true, '--quiet' => true, '--memory' => 2048])->assertSuccessful();

        $this->assertSame([0, 0], [DB::table('jobs')->count(), DB::table('failed_jobs')->count()]);
        $this->assertSame($told, $student->notifications()->count(), 'notices on the site');
        $this->assertCount($told, Mail::mailer()->getSymfonyTransport()->messages(), 'emails');
    }

    public static function changesBeforeTheWorkerRuns(): array
    {
        return [
            'nothing changed' => [null, 1],
            'enrolment ended' => ['end', 0],
            'course unpublished' => ['unpublish', 0],
            'course deleted' => ['delete', 0],
        ];
    }

    public function test_the_cover_of_a_deleted_course_is_gone(): void
    {
        Storage::fake('local');
        $course = Course::factory()->create(['self_enrolment' => true]);
        $student = User::factory()->enrolledIn($course, CourseRole::Student)->create();
        $outsider = User::factory()->create();
        $cover = route('files.show', FileStore::store($course, UploadedFile::fake()->image('cover.png'), 'cover', $student));

        $this->actingAs($student)->get($cover)->assertOk();
        $this->actingAs($outsider)->get($cover)->assertOk();

        $course->delete();

        $this->assertSame([404, 404], [
            $this->actingAs($student->fresh())->get($cover)->getStatusCode(),
            $this->actingAs($outsider->fresh())->get($cover)->getStatusCode(),
        ]);
    }

    public function test_the_profile_stops_telling_which_addresses_have_an_account(): void
    {
        User::factory()->create(['email' => 'teacher@example.com']);
        $student = User::factory()->create();

        // A blank name keeps every try from being saved, so only the answer about the address is left.
        $try = fn (string $email) => Livewire::actingAs($student)->test(Profile::class)
            ->set('name', '')->set('email', $email)->call('updateProfileInformation');

        foreach (range(1, 60) as $n) {
            $try("guess{$n}@example.com");
        }

        $try('teacher@example.com')->assertHasNoErrors(['email' => 'unique']);
    }
}
