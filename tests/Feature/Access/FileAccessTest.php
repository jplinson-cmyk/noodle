<?php

namespace Tests\Feature\Access;

use App\Enums\CourseRole;
use App\Files\FileStore;
use App\Grades\GradeBook;
use App\Models\Discussion;
use App\Models\File;
use App\Models\Post;
use App\Models\Submission;
use App\Models\User;
use App\Personal\PrivateFiles;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;

class FileAccessTest extends AccessTestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
    }

    /**
     * Columns: admin, manager, teacher, assistant, student, other.
     *
     * @return array<string, array{callable(self): File, string, string}> file, who may open it, who may delete it
     */
    public static function files(): array
    {
        return [
            'course cover' => [fn (self $t) => $t->attach($t->course, 'cover'), 'YYYYYn', 'YYYffn'],
            'cover of a joinable course' => [fn (self $t) => $t->attach($t->courseWith(['self_enrolment' => true]), 'cover'), 'YYYYYY', 'YYYfff'],
            'cover of an unpublished course' => [fn (self $t) => $t->attach($t->courseWith(['is_published' => false]), 'cover'), 'YYYYnn', 'YYYfnn'],
            'activity' => [fn (self $t) => $t->attach($t->activity()), 'YYYYYn', 'YYYffn'],
            'hidden activity' => [fn (self $t) => $t->attach($t->activity(attributes: ['is_visible' => false])), 'YYYYnn', 'YYYfnn'],
            'activity not yet open' => [fn (self $t) => $t->attach($t->activity(attributes: ['opens_at' => now()->addDay()])), 'YYYYfn', 'YYYffn'],
            'deleted activity' => [function (self $t) {
                $activity = $t->activity();
                $file = $t->attach($activity);
                $activity->delete();

                return $file;
            }, 'nnnnnn', 'nnnnnn'],
            'submitted work' => [fn (self $t) => $t->attach($t->submission('submitted'), 'work'), 'YYYYYn', 'fffffn'],
            'draft work' => [fn (self $t) => $t->attach($t->submission(), 'work'), 'nnnnYn', 'ffffYn'],
            'released feedback' => [fn (self $t) => $t->attach($t->submission('marked'), 'feedback'), 'YYYYYn', 'YYYYfn'],
            'feedback not released' => [fn (self $t) => $t->attach($t->submission('marked', released: false), 'feedback'), 'YYYYnn', 'YYYYfn'],
            "student's forum post" => [fn (self $t) => $t->attach($t->studentPost()), 'YYYYYn', 'YYYYYn'],
            'removed forum post' => [function (self $t) {
                $post = $t->studentPost();
                $file = $t->attach($post);
                $post->delete();

                return $file;
            }, 'YYYYnn', 'fffffn'],
            'private file of the student' => [fn (self $t) => $t->attach($t->student, PrivateFiles::COLLECTION), 'nnnnYn', 'nnnnnn'],
            'something else' => [fn (self $t) => $t->attach($t->student), 'nnnnnn', 'nnnnnn'],
        ];
    }

    #[DataProvider('files')]
    public function test_a_file_follows_the_rules_of_what_it_is_attached_to(callable $make, string $view, string $delete): void
    {
        $file = $make($this);

        $this->assertAccess($view, fn (User $user) => $this->actingAs($user)->get(route('files.show', $file))->getStatusCode());
        $this->assertAccess($delete, function (User $user) use ($file): int {
            $answer = Gate::forUser($user)->inspect('delete', $file->fresh());

            return $answer->allowed() ? 200 : ($answer->status() ?? 403);
        });
    }

    public function test_a_signed_out_visitor_is_sent_to_sign_in(): void
    {
        $this->get(route('files.show', $this->attach($this->activity())))->assertRedirect(route('login'));
    }

    public function test_a_classmate_cannot_open_another_students_work_or_feedback(): void
    {
        $classmate = $this->person(CourseRole::Student);

        foreach (['work', 'feedback'] as $collection) {
            $file = $this->attach($this->submission('marked'), $collection);
            $this->actingAs($classmate)->get(route('files.show', $file))->assertNotFound();
        }
    }

    public function test_access_ends_with_the_enrolment(): void
    {
        $file = $this->attach($this->activity());
        $this->enrolmentOf($this->student)->update(['ended_at' => now()]);

        $this->actingAs($this->student->fresh())->get(route('files.show', $file))->assertNotFound();
    }

    public function test_only_images_and_pdfs_open_in_the_browser(): void
    {
        $file = $this->attach($this->activity());
        $this->actingAs($this->student);

        foreach (['image/png' => 'inline', 'application/pdf' => 'inline', 'image/svg+xml' => 'attachment', 'text/html' => 'attachment', 'application/zip' => 'attachment'] as $mime => $disposition) {
            $file->update(['mime' => $mime]);
            $response = $this->get(route('files.show', $file))->assertOk()->assertHeader('X-Content-Type-Options', 'nosniff');

            $this->assertStringStartsWith($disposition.';', $response->headers->get('Content-Disposition'));
            $this->assertStringContainsString('private', $response->headers->get('Cache-Control'));
        }
    }

    public function test_the_download_has_the_original_name_and_content(): void
    {
        $upload = UploadedFile::fake()->createWithContent('Übung 1 100%.txt', 'hello');
        $file = FileStore::store($this->activity(), $upload, 'content', $this->people['teacher']);

        $response = $this->actingAs($this->student)->get(route('files.show', $file))->assertOk();

        $this->assertSame('hello', $response->streamedContent());
        $this->assertStringContainsString(rawurlencode('Übung 1 100%.txt'), $response->headers->get('Content-Disposition'));
    }

    public function test_missing_content_is_a_404(): void
    {
        $file = $this->attach($this->activity());
        Storage::disk('local')->delete($file->path);

        $this->actingAs($this->student)->get(route('files.show', $file))->assertNotFound();
        $this->get('/files/999999')->assertNotFound();
        $this->get('/files/1%20or%201')->assertNotFound();
    }

    public function attach(Model $owner, string $collection = 'content'): File
    {
        return FileStore::store($owner, UploadedFile::fake()->create('notes.pdf', 10), $collection, $this->people['teacher']);
    }

    public function submission(?string $state = null, bool $released = true): Submission
    {
        $activity = $this->activity('assignment');
        GradeBook::itemFor($activity)->update(['is_visible' => $released]);
        $factory = Submission::factory()->for($activity)->for($this->student);

        return ($state ? $factory->{$state}() : $factory)->create();
    }

    public function studentPost(): Post
    {
        $discussion = Discussion::factory()->for($this->activity('forum'))->create();

        return Post::factory()->for($discussion)->for($this->student)->create();
    }
}
