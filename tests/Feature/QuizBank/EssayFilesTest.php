<?php

namespace Tests\Feature\QuizBank;

use App\Livewire\Quizzes\Question\AnswerFiles;
use App\Livewire\Quizzes\Taking\TakeQuiz;
use App\Models\Activity;
use App\Models\File;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\User;
use App\Quizzes\AnswerMarker;
use App\Quizzes\Attempts;
use App\Quizzes\Authoring\QuizContents;
use App\Quizzes\EssayFiles;
use App\Quizzes\QuizType;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

class EssayFilesTest extends QuizBankTestCase
{
    private Activity $quiz;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        Storage::fake('local');
        $this->quiz = Activity::factory()->for($this->course)->quiz()->create();
        $this->student = $this->person('student');
    }

    public function test_files_and_text_of_one_answer_are_saved_side_by_side(): void
    {
        $answer = $this->start(['attachments' => '2', 'attachments_required' => '1']);
        $page = Livewire::actingAs($this->student)->test(TakeQuiz::class, ['attempt' => $answer->attempt])
            ->assertSeeLivewire(AnswerFiles::class)->assertSee('You can add up to 2 files. At least 1 file is needed.');

        $this->files($answer)->set('uploads', [$this->upload('plan.txt')])->assertHasNoErrors()->assertSee('plan.txt')->assertSet('uploads', []);
        $page->set("responses.{$answer->id}", 'My words')->assertHasNoErrors();
        $this->files($answer)->set('uploads', [$this->upload('photo.txt')])->assertHasNoErrors();

        $response = $answer->refresh()->response;
        $this->assertSame('My words', $response['text']);
        $this->assertSame(['plan.txt', 'photo.txt'], array_column($response['files'], 'name'));
        $this->assertSame('My words [plan.txt, photo.txt]', AnswerMarker::describe($answer->question, $response));

        // Emptying the box leaves the files, and removing a file leaves the text.
        $page->set("responses.{$answer->id}", '');
        $this->assertCount(2, $answer->refresh()->response['files']);

        $this->files($answer)->call('removeFile', $response['files'][0]['id'])->assertHasNoErrors()->assertDontSee('plan.txt');
        $this->assertSame(['photo.txt'], array_column($answer->refresh()->response['files'], 'name'));
        Storage::disk('local')->assertCount('files', 1);

        $this->files($answer)->call('removeFile', $response['files'][1]['id']);
        $this->assertTrue(AnswerMarker::isBlank($answer->refresh()->response));
    }

    public function test_only_what_the_question_allows_is_taken(): void
    {
        $answer = $this->start(['attachments' => '1', 'file_types' => 'PDF, .txt', 'max_file_mb' => '1']);

        $this->files($answer)->assertSee('Accepted types: pdf, txt.')->assertSee('Up to 1 MB each.')
            ->set('uploads', [UploadedFile::fake()->image('photo.png')])->assertHasErrors('uploads.0')->assertSee('photo.png cannot be used here.')
            ->set('uploads', [UploadedFile::fake()->create('big.pdf', 1100, 'application/pdf')])->assertHasErrors('uploads.0')
            ->set('uploads', [$this->upload('one.txt'), $this->upload('two.txt')])->assertHasErrors('uploads')
            ->set('uploads', [$this->upload('one.txt')])->assertHasNoErrors()
            ->set('uploads', [$this->upload('two.txt')])->assertHasErrors('uploads');

        $this->assertSame(['one.txt'], File::pluck('name')->all());

        // A question without attachments takes nothing, even from a hand-made request.
        $this->files($this->start([]))->set('uploads', [$this->upload('one.txt')])->assertHasErrors('uploads');
        $this->assertSame(1, File::count());
    }

    public function test_a_question_with_files_only_has_no_text_box_and_waits_for_a_person(): void
    {
        $answer = $this->start(['format' => 'none', 'attachments' => '1']);

        Livewire::actingAs($this->student)->test(TakeQuiz::class, ['attempt' => $answer->attempt])
            ->assertSee('Add your answer as a file.')->assertDontSeeHtml('<textarea')
            ->set("responses.{$answer->id}", 'smuggled text');
        $this->assertNull($answer->refresh()->response);

        $this->files($answer)->set('uploads', [$this->upload('essay.txt')]);
        Attempts::submit($answer->attempt);

        $answer->refresh();
        $this->assertSame([null, 'needs_marking', 'submitted'], [$answer->points, $answer->state, $answer->attempt->fresh()->status->value]);
        $this->actingAs($this->teacher)->get(route('quizzes.mark', $answer->attempt))->assertOk()->assertSee('essay.txt')->assertDontSee('Not answered');
    }

    public function test_files_can_be_put_in_the_text(): void
    {
        $answer = $this->start(['format' => 'editor_files']);

        $this->files($answer, 'markdown-responses-1')->set('uploads', [UploadedFile::fake()->image('leaf.png')])->assertHasNoErrors()->assertSee('Put in the text');
        $this->files($answer)->assertDontSee('Put in the text');
    }

    public function test_only_the_student_and_their_markers_open_a_file(): void
    {
        $answer = $this->start(['attachments' => '1']);
        $this->files($answer)->set('uploads', [$this->upload('essay.txt')]);
        $url = EssayFiles::url($answer->refresh()->response['files'][0]['id']);

        foreach ([[$this->student, 200], [$this->teacher, 200], [$this->person('assistant'), 200], [$this->person('student'), 404], [User::factory()->create(), 404]] as [$person, $status]) {
            $this->actingAs($person)->get($url)->assertStatus($status);
        }

        // This address serves essay files only, whatever the person may see elsewhere.
        $this->actingAs($this->teacher)->get(EssayFiles::url(File::factory()->for($this->quiz, 'attachable')->create()->id))->assertNotFound();

        $classmate = $this->person('student');
        Livewire::actingAs($classmate)->test(AnswerFiles::class, ['answerId' => $answer->id])->assertNotFound();
        $this->files($answer)->call('removeFile', File::factory()->for($this->quiz, 'attachable')->create()->id)->assertNotFound();
    }

    public function test_nothing_changes_after_the_attempt_ends(): void
    {
        $answer = $this->start(['attachments' => '2']);
        $page = $this->files($answer)->set('uploads', [$this->upload('in-time.txt')])->assertHasNoErrors();
        Attempts::submit($answer->attempt);

        $page->set('uploads', [$this->upload('late.txt')])->assertHasErrors('uploads')->assertSee('This attempt has ended.')
            ->call('removeFile', File::sole()->id)->assertHasErrors('uploads');
        $this->assertSame(['in-time.txt'], File::pluck('name')->all());
    }

    public function test_each_attempt_has_its_own_files_and_they_go_with_it(): void
    {
        $this->quiz->quiz->update(['builds_on_last' => true, 'max_attempts' => null]);
        $old = $this->start(['format' => 'editor_files', 'attachments' => '2']);
        $this->files($old)->set('uploads', [$this->upload('essay.txt')]);
        $file = File::sole();
        Attempts::save($old->refresh(), [...$old->response, 'text' => 'See [essay.txt]('.EssayFiles::url($file->id).')']);
        Attempts::submit($old->attempt);

        $new = Attempts::start($this->quiz->fresh(), $this->student)->answers()->sole();
        $copy = File::whereKeyNot($file->id)->sole();
        $this->assertSame([['id' => $copy->id, 'name' => 'essay.txt', 'size' => $copy->size]], $new->response['files']);
        $this->assertSame('See [essay.txt]('.EssayFiles::url($copy->id).')', $new->response['text']);

        $old->attempt->answers()->delete();
        $old->attempt->delete();
        $this->assertModelMissing($file);
        Storage::disk('local')->assertMissing($file->path);
        $this->actingAs($this->student)->get(EssayFiles::url($copy->id))->assertOk();

        (new QuizType)->reset($this->quiz->fresh());
        $this->assertSame([0, 0], [QuizAttempt::count(), File::count()]);
        Storage::disk('local')->assertCount('files', 0);
    }

    public function test_a_new_attempt_never_copies_the_file_of_someone_else(): void
    {
        $theirs = $this->start(['attachments' => '1']);
        $this->files($theirs)->set('uploads', [$this->upload('secret.txt')]);

        // An answer restored from a backup can still hold ids of another site.
        $this->quiz->quiz->update(['builds_on_last' => true, 'max_attempts' => null]);
        $mine = $this->start(['attachments' => '1']);
        $mine->update(['response' => $theirs->refresh()->response]);
        Attempts::submit($mine->attempt);

        $new = Attempts::start($this->quiz->fresh(), $this->student)->answers()->sole();
        $this->assertSame([[], 1], [$new->response['files'], File::count()]);
    }

    /** @param  array<string, mixed>  $fields  of the essay */
    private function start(array $fields): QuizAnswer
    {
        $this->quiz->slots()->delete();
        QuizContents::add($this->quiz, [$this->make('essay', $fields)]);
        $this->quiz->forceFill(['is_visible' => true])->saveQuietly();

        return Attempts::start($this->quiz->fresh(), $this->student = $this->person('student'))->answers()->sole();
    }

    private function files(QuizAnswer $answer, ?string $textBox = null): Testable
    {
        return Livewire::actingAs($this->student)->test(AnswerFiles::class, ['answerId' => $answer->id, 'textBox' => $textBox]);
    }

    private function upload(string $name): UploadedFile
    {
        return UploadedFile::fake()->createWithContent($name, "Plain words in {$name}");
    }
}
