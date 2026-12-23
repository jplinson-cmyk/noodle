<?php

namespace Tests\Feature\Assignments;

use App\Assignments\Submissions;
use App\Enums\CourseRole;
use App\Enums\SubmissionStatus;
use App\Grades\GradeBook;
use App\Livewire\Grades\CourseGrades;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\Grade;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class MarkingTest extends AssignmentTestCase
{
    public function test_asg_6_every_student_is_listed_with_a_status(): void
    {
        $returned = User::factory()->enrolledIn($this->course)->create(['name' => 'Cleo Third']);
        $marked = User::factory()->enrolledIn($this->course)->create(['name' => 'Dan Fourth']);
        $former = User::factory()->create(['name' => 'Eve Former']);

        $this->sent($this->classmate, ['submitted_at' => now()->addWeeks(2)]);
        Submissions::reopen($this->sent($returned), 'Again please');
        Submissions::mark($this->sent($marked), $this->teacher, 61.5, null);
        $this->sent($former);

        $this->listing()->assertSeeInOrder(['Ada First', 'Not submitted', 'Ben Second', 'Submitted', 'Late', 'Cleo Third', 'Returned', 'Dan Fourth', 'Graded', '61.5'])
            ->assertDontSee('Eve Former')
            ->set('show', 'to_mark')->assertSee('Ben Second')->assertDontSee(['Ada First', 'Cleo Third', 'Dan Fourth'])
            ->set('show', 'not_submitted')->assertSee('Ada First')->assertDontSee(['Ben Second', 'Cleo Third', 'Dan Fourth'])
            ->set('show', 'returned')->assertSee('Cleo Third')->assertDontSee(['Ada First', 'Ben Second', 'Dan Fourth'])
            ->set('show', 'marked')->assertSee('Dan Fourth')->assertDontSee(['Ada First', 'Ben Second', 'Cleo Third'])
            ->set('show', 'nonsense')->assertSee('Ada First');
    }

    public function test_x_10_the_list_is_paged_and_its_queries_do_not_grow(): void
    {
        $this->sent();
        $this->queries(fn () => $this->listing()); // fills the settings cache
        $before = $this->queries(fn () => $this->listing());

        User::factory()->count(30)->enrolledIn($this->course)->create()->each(fn (User $user) => $this->sent($user));

        $this->assertSame($before, $this->queries(fn () => $this->listing()));
        $this->assertSame(10, substr_count($this->listing()->html(), 'wire:key="student-'));
    }

    public function test_x_10_earlier_versions_add_no_queries_to_the_marking_page(): void
    {
        $sent = $this->sent();
        $this->queries(fn () => $this->marking($sent)); // fills the settings cache
        $before = $this->queries(fn () => $this->marking($sent));

        foreach (range(2, 5) as $number) {
            $sent = Submissions::sendAgain($sent, "Version $number");
        }

        $this->assertSame($before, $this->queries(fn () => $this->marking($sent)->assertSee('Version 1')));
    }

    private function queries(callable $page): int
    {
        DB::flushQueryLog();
        DB::enableQueryLog();
        $page();

        return count(DB::getQueryLog());
    }

    public function test_asg_6_next_goes_to_the_oldest_waiting_work_after_this_one(): void
    {
        $third = User::factory()->enrolledIn($this->course)->create();
        $a = $this->sent($this->student, ['submitted_at' => now()->subHours(3)]);
        $b = $this->sent($this->classmate, ['submitted_at' => now()->subHours(2)]);
        $c = $this->sent($third, ['submitted_at' => now()->subHour()]);

        $this->marking($a)->assertSee('Save and show next')
            ->set('points', '10')->call('save', true)->assertRedirect(route('assignments.mark', $b));
        $this->marking($b)->set('points', '10')->call('save', true)->assertRedirect(route('assignments.mark', $c));
        $this->marking($c)->set('points', '10')->call('save', true)->assertRedirect(route('assignments.submissions', $this->activity));
    }

    public function test_asg_7_a_mark_with_feedback_and_a_file_is_saved(): void
    {
        $sent = $this->sent();

        $this->marking($sent, $this->assistant)
            ->set('points', '72.25')->set('feedback', 'Well argued')
            ->set('uploads', [UploadedFile::fake()->createWithContent('comments.txt', 'c')])
            ->call('save')->assertHasNoErrors()->assertSee('comments.txt');

        $grade = Grade::sole();
        $this->assertSame(['72.25', 'Well argued', $this->assistant->id, $this->student->id],
            [$grade->points, $grade->feedback, $grade->graded_by, $grade->user_id]);
        $this->assertSame(SubmissionStatus::Marked, $sent->fresh()->status);
        $this->assertSame('feedback', $sent->files()->sole()->collection);

        // Reopening the page shows what was saved, and clearing the feedback clears it.
        $this->marking($sent)->assertSet('points', '72.25')->set('feedback', '')->call('save')
            ->call('removeFile', $sent->files()->sole()->id);
        $this->assertNull($grade->fresh()->feedback);
        $this->assertSame(0, $sent->files()->count());
    }

    #[DataProvider('badMarks')]
    public function test_asg_7_marks_outside_the_range_are_refused(string $points): void
    {
        $sent = $this->sent();

        $this->marking($sent)->set('points', $points)->call('save')->assertHasErrors('points');

        $this->assertSame(0, Grade::count());
        $this->assertSame(SubmissionStatus::Submitted, $sent->fresh()->status);
    }

    public static function badMarks(): array
    {
        return [['-1'], ['100.01'], ['10.123'], [''], ['ten']];
    }

    public function test_a_mark_typed_in_the_gradebook_takes_the_work_off_the_marking_list(): void
    {
        $this->sent();
        $this->sent($this->classmate);

        Livewire::actingAs($this->teacher->fresh())->test(CourseGrades::class, ['course' => $this->course])
            ->call('saveMark', $this->activity->gradeItem->id, $this->student->id, '70')->assertSet('cellErrors', []);

        $this->assertEquals(70, Grade::sole()->points);
        $this->assertSame([$this->classmate->id], Submissions::toMark($this->activity)->pluck('user_id')->all());
        $this->home()->call('startAgain')->assertHasErrors('submission')->assertSet('sendingAgain', false);
    }

    public function test_only_the_latest_version_can_be_marked(): void
    {
        $first = $this->sent();
        $open = $this->marking($first)->set('points', '50');
        $second = Submissions::sendAgain($first->fresh(), 'newer');

        $open->call('save')->assertHasErrors('submission');
        $this->marking($first)->assertSee('sent a newer version')->assertSee(route('assignments.mark', $second));
        $this->assertSame(0, Grade::whereNotNull('points')->count());
        $this->assertSame(SubmissionStatus::Submitted, $second->fresh()->status);

        $this->expectException(ValidationException::class);
        Submissions::reopen($first->fresh(), 'old one');
    }

    public function test_asg_8_release_shows_every_saved_mark_and_tells_those_students(): void
    {
        Submissions::mark($this->sent(), $this->teacher, 80, null);
        $this->sent($this->classmate);
        $this->assertSame(0, $this->student->notifications()->count());

        $this->listing()->assertSee('1 mark is saved')->call('release')->assertSee('Marks are released');

        $this->assertTrue($this->activity->gradeItem->fresh()->is_visible);
        $this->assertSame(1, $this->student->notifications()->count());
        $this->assertSame(0, $this->classmate->notifications()->count());
    }

    public function test_asg_9_returned_work_gets_one_more_try_and_keeps_the_earlier_mark(): void
    {
        $sent = $this->sent();
        Submissions::mark($sent, $this->teacher, 40, 'Private until release');
        $this->activity->update(['due_at' => now()->subDays(2), 'closes_at' => now()->subDay()]);
        $page = $this->marking($sent)->set('note', '');

        $page->call('returnWork')->assertHasErrors('note');
        $page->set('note', 'Add your **sources**')->call('returnWork')->assertHasErrors('until');
        $page->set('until', now()->subHour()->format('Y-m-d\TH:i'))->call('returnWork')->assertHasErrors('until');
        $page->set('until', now()->addDays(2)->format('Y-m-d\TH:i'))->call('returnWork')->assertHasNoErrors()->assertSee('Waiting for the student');

        $this->assertEquals(40, Grade::sole()->points);
        $this->assertSame(1, AuditEvent::where('name', 'submission.reopened')->count());
        $this->assertSame(1, $this->student->notifications()->where('type', 'assignment.returned')->count());
        $this->assertStringNotContainsString('sources', json_encode($this->student->notifications()->first()->data));

        // The student sees the comments at once, but not the hidden mark or its feedback.
        $this->home()->assertSee('Returned for another try')->assertSee('sources')->assertDontSee('Private until release')
            ->set('body', 'With sources')->call('submit')->assertHasNoErrors()->assertDontSee('sources</strong>', false);

        $second = $this->work();
        $this->assertSame([2, SubmissionStatus::Submitted, false], [$second->number, $second->status, $second->isLate()]);
        $this->assertSame([$second->id], Submissions::toMark($this->activity)->pluck('id')->all());
        $this->assertSame($sent->body, $sent->fresh()->body);
    }

    public function test_each_attempt_keeps_its_own_mark_and_a_returned_one_starts_with_the_old_text_and_files(): void
    {
        $this->activity->gradeItem->update(['is_visible' => true]);
        $this->home()->set('body', 'One')->set('uploads', [UploadedFile::fake()->createWithContent('moon.txt', 'x')])->call('submit')->assertHasNoErrors();
        $first = $this->work();
        $this->travel(1)->hours();
        $this->marking($first)->set('points', '40')->set('feedback', 'Too short')->call('save')->assertHasNoErrors()
            ->set('note', 'Again')->call('returnWork')->assertHasNoErrors();

        // The mark belongs to the attempt before, also while the new one waits.
        $page = $this->home()->assertSeeInOrder(['Grading status', 'Not graded', 'moon.txt', 'Previous attempts', 'Attempt 1', 'Too short'])->assertSet('body', 'One');
        $this->assertSame(1, substr_count($page->html(), 'Too short'));
        $this->assertSame(['x', 'x'], array_map(fn (Submission $work) => Storage::disk('local')->get($work->files()->sole()->path), [$first, $this->work()]));

        $this->travel(1)->hours();
        $this->home()->set('body', 'Two')->call('submit')->assertHasNoErrors()
            ->assertSeeInOrder(['Submitted for grading', 'Not graded', 'Previous attempts', '40.00', 'Too short']);
        $second = $this->work();
        $this->marking($second)->assertSet('points', '')->assertSet('feedback', '');
        $this->listing()->assertDontSee('40 / 100');

        // The same number again is a mark for the new attempt.
        $this->travel(1)->hours();
        $this->marking($second)->set('points', '40')->set('feedback', 'Too short')->call('save')->assertHasNoErrors()->assertSet('points', '40');
        $this->home()->assertSeeInOrder(['Graded', '40.00', 'Too short', 'Previous attempts', '40.00', 'Too short']);
        $this->marking($second)->set('points', '90')->set('feedback', 'Much better')->call('save');

        $this->home()->assertSeeInOrder(['Graded', '90.00', 'Much better', 'Previous attempts', '40.00', 'Too short']);
        $this->listing()->assertSee('90 / 100');
    }

    public function test_work_is_returned_only_once_and_never_after_the_course_ends(): void
    {
        $sent = $this->sent();
        $page = $this->marking($sent)->set('note', 'Again')->call('returnWork')->assertHasNoErrors();
        $page->set('note', 'Again')->call('returnWork')->assertHasErrors('submission');
        $this->assertSame(2, Submission::count());

        $other = $this->sent($this->classmate);
        $this->course->update(['ends_at' => now()->subMinute()]);
        $this->marking($other)->set('note', 'Again')->call('returnWork')->assertHasErrors('until');
        $this->assertSame(3, Submission::count());
    }

    public function test_an_extension_is_saved_changed_and_removed(): void
    {
        $until = $this->activity->due_at->copy()->addDays(3)->startOfMinute();

        $this->listing()->call('editExtension', $this->student->id)
            ->set('until', $this->activity->due_at->copy()->subDay()->format('Y-m-d\TH:i'))->call('saveExtension')->assertHasErrors('until')
            ->set('until', $until->format('Y-m-d\TH:i'))->call('saveExtension')->assertHasNoErrors()
            ->assertSee('Not submitted')
            ->call('editExtension', $this->student->id)->assertSet('until', $until->format('Y-m-d\TH:i'));

        $this->assertTrue($this->work()->extended_until->equalTo($until));
        $this->assertSame(SubmissionStatus::Draft, $this->work()->status);

        $this->listing()->call('editExtension', $this->student->id)->set('until', '')->call('saveExtension');
        $this->assertNull($this->work()->extended_until);
        $this->assertSame(1, Submission::count());
    }

    public function test_students_outsiders_and_other_teachers_cannot_open_the_staff_pages(): void
    {
        $sent = $this->sent();
        $elsewhere = User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create();

        $this->actingAs($this->student)->get(route('assignments.submissions', $this->activity))->assertForbidden();
        $this->actingAs($this->student)->get(route('assignments.mark', $sent))->assertForbidden();
        $this->actingAs($this->classmate)->get(route('assignments.mark', $sent))->assertNotFound();

        foreach ([$elsewhere, User::factory()->create()] as $outsider) {
            $this->actingAs($outsider)->get(route('assignments.submissions', $this->activity))->assertNotFound();
            $this->actingAs($outsider)->get(route('assignments.mark', $sent))->assertNotFound();
        }

        auth()->logout();
        $this->get(route('assignments.submissions', $this->activity))->assertRedirect(route('login'));
        $this->get(route('assignments.mark', $sent))->assertRedirect(route('login'));
    }

    public function test_staff_pages_open_for_each_staff_role(): void
    {
        $sent = $this->sent();

        foreach ([$this->teacher, $this->assistant, User::factory()->admin()->create(), User::factory()->manager()->create()] as $staff) {
            $this->actingAs($staff)->get(route('assignments.submissions', $this->activity))->assertOk()->assertSee('Ada First');
            $this->actingAs($staff)->get(route('assignments.mark', $sent))->assertOk()->assertSee('Ada First');
        }
    }

    public function test_someone_who_loses_their_role_cannot_use_a_page_left_open(): void
    {
        $sent = $this->sent();
        $list = $this->listing();
        $page = $this->marking($sent)->set('points', '10');

        $this->teacher->enrolments()->update(['ended_at' => now()]);
        auth()->setUser($this->teacher->fresh());

        $page->call('save')->assertNotFound();
        $list->call('editExtension', $this->student->id)->assertNotFound();
        $this->assertSame(0, Grade::count());
    }

    public function test_an_assistant_marks_but_cannot_release(): void
    {
        $this->sent();

        $this->listing($this->assistant)->assertDontSee('Release marks')->call('release')->assertForbidden();

        $this->assertFalse($this->activity->gradeItem->fresh()->is_visible);
    }

    public function test_nobody_marks_or_extends_their_own_work(): void
    {
        $manager = User::factory()->manager()->enrolledIn($this->course)->create();
        $own = $this->sent($manager);

        $this->actingAs($manager)->get(route('assignments.mark', $own))->assertForbidden();
        $this->listing($manager)->assertDontSee(route('assignments.mark', $own))->call('editExtension', $manager->id)->assertForbidden();
    }

    public function test_x_4_a_student_from_another_course_cannot_be_reached(): void
    {
        $stranger = User::factory()->enrolledIn(Course::factory()->create())->create();

        $this->listing()->call('editExtension', $stranger->id)->assertNotFound();
    }

    public function test_the_pages_do_not_open_for_other_types_or_deleted_work(): void
    {
        $page = Activity::factory()->for($this->course)->page()->create();
        $sent = $this->sent();

        $this->actingAs($this->teacher)->get(route('assignments.submissions', $page))->assertNotFound();

        $this->activity->delete();
        $this->get(route('assignments.submissions', $this->activity))->assertNotFound();
        $this->get(route('assignments.mark', $sent))->assertNotFound();
    }

    public function test_the_marked_student_must_be_the_one_on_the_page(): void
    {
        $this->sent($this->classmate);
        $page = $this->marking($this->sent())->set('points', '5')->call('save');

        $this->assertSame([$this->student->id], Grade::whereNotNull('points')->pluck('user_id')->all());
        $this->assertSame(0, GradeBook::itemFor($this->activity)->grades()->where('user_id', $this->classmate->id)->count());

        $this->expectExceptionMessage('Cannot update locked property');
        $page->set('submission', $this->work($this->classmate)->id);
    }
}
