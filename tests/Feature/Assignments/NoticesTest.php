<?php

namespace Tests\Feature\Assignments;

use App\Files\FileStore;
use App\Models\GradeItem;
use App\Models\User;
use App\Notifications\Assignments\WorkReceived;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;

/** Who is told about new work, who may open feedback files, and what the grader costs. */
class NoticesTest extends AssignmentTestCase
{
    public function test_markers_hear_about_new_work_only_when_the_teacher_wants_it(): void
    {
        Notification::fake();
        $this->home()->set('body', 'One')->call('submit');
        Notification::assertNotSentTo([$this->teacher, $this->assistant], WorkReceived::class);

        $this->activity->assignment->update(['notify_late' => true]);
        $this->home($this->classmate)->set('body', 'Two')->call('submit');
        Notification::assertNotSentTo([$this->teacher, $this->assistant], WorkReceived::class);

        $this->activity->update(['due_at' => now()->subMinute()]);
        $this->home()->call('startAgain')->set('body', 'Three')->call('sendAgain')->assertHasNoErrors();
        Notification::assertSentTo([$this->teacher, $this->assistant], WorkReceived::class, fn (WorkReceived $notice) => $notice->late);
        Notification::assertNotSentTo([$this->student, $this->classmate], WorkReceived::class);
    }

    public function test_with_separate_groups_an_assistant_hears_only_about_their_own_groups(): void
    {
        $this->activity->assignment->update(['notify_graders' => true]);
        $this->activity->update(['group_mode' => 'separate']);
        $this->group($this->student, $this->assistant);
        Notification::fake();

        $this->home($this->classmate)->set('body', 'Not theirs')->call('submit');
        Notification::assertNotSentTo($this->assistant, WorkReceived::class);
        Notification::assertSentTo($this->teacher, WorkReceived::class);

        $this->home()->set('body', 'Theirs')->call('submit');
        Notification::assertSentTo($this->assistant, WorkReceived::class);
    }

    public function test_feedback_files_open_only_after_release(): void
    {
        $this->activity->assignment->update(['feedback_files' => true]);
        $sent = $this->sent();
        $this->marking($sent)->set('points', '70')->set('uploads', [UploadedFile::fake()->createWithContent('notes.txt', 'x')])->call('save')->assertHasNoErrors();
        $file = $sent->files()->where('collection', 'feedback')->sole();

        $this->actingAs($this->student)->get(route('files.show', $file))->assertNotFound();
        $this->home()->assertDontSee('notes.txt');

        $this->activity->gradeItem->update(['is_visible' => true]);
        $this->home()->assertSee('notes.txt');
        $this->actingAs($this->student)->get(route('files.show', $file))->assertOk();
        $this->actingAs($this->classmate)->get(route('files.show', $file))->assertNotFound();

        // Hidden again for this student alone, in the gradebook.
        GradeItem::find($this->activity->gradeItem->id)->grades()->update(['is_hidden' => true]);
        $this->actingAs($this->student)->get(route('files.show', $file))->assertNotFound();
        $this->home()->assertDontSee('notes.txt')->assertDontSee('70.00');
    }

    public function test_the_grader_and_the_group_list_ask_the_same_number_of_questions_for_any_class_size(): void
    {
        $this->activity->assignment->update(['team_submission' => true]);
        $this->activity->update(['group_mode' => 'visible']);
        $pages = [
            fn () => $this->grader($this->student)->assertOk(),
            fn () => $this->listing()->set('quick', true)->assertOk(),
            fn () => $this->home($this->teacher)->assertOk(),
        ];
        $count = function (callable $page): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $page();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };

        $this->team($this->student, $this->classmate);
        $pages[0](); // the first page also fills caches
        $before = array_map($count, $pages);

        foreach (range(1, 4) as $number) {
            $this->team(...User::factory()->count(2)->enrolledIn($this->course)->create()->all());
        }

        $this->assertSame($before, array_map($count, $pages));
    }

    /** A group with sent work and one file. */
    private function team(User $first, User ...$others): void
    {
        $sent = $this->sent($first, ['group_id' => $this->group($first, ...$others)->id]);
        FileStore::store($sent, UploadedFile::fake()->createWithContent('a.txt', 'a'), 'work', $first);
    }
}
